import { randomUUID } from "node:crypto";
import { parseRecipeQuantity, parseServings, quantityDecimal, quantityUnitDefinition, scaleRecipeQuantity } from "@/lib/quantities";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import type { DatabaseRow } from "@/lib/server/db";
import type { PlannedMeal, ProcurementRun, Recipe, RecipeIngredient } from "@/lib/types";
import { getRecipe } from "./recipe-service";
import { lockPlanningMutation } from "./mutation-lock";
import { expectedRevision, planningId, planningObject, recipeUnit } from "./recipe-validation";
import { planningRange, validateMealInput, validateMealUpdate, validateRunInput } from "./meal-validation";

function query<T extends DatabaseRow = DatabaseRow>(context: HouseholdContext, sql: string, params: readonly unknown[] = []) {
  return queryHouseholdDatabase<T>(context, "planning", sql, params);
}
const now = () => new Date().toISOString();
const RUN_SELECT = "SELECT r.*,r.start_on::text AS start_date,r.end_on::text AS end_date FROM planning_procurement_runs r";
function runDto(row: DatabaseRow): ProcurementRun {
  return { id: String(row.id), startOn: String(row.start_date), endOn: String(row.end_date),
    shoppingListId: row.shopping_list_id == null ? null : Number(row.shopping_list_id), status: row.status as ProcurementRun["status"],
    revision: Number(row.revision), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}

export async function fetchProcurementRuns(context: HouseholdContext): Promise<ProcurementRun[]> {
  return (await query(context, `${RUN_SELECT} ORDER BY (r.status='active') DESC,r.created_at DESC,r.id`)).rows.map(runDto);
}

async function lockActiveRun(context: HouseholdContext): Promise<ProcurementRun | null> {
  const rows = await query(context, `${RUN_SELECT} WHERE r.status='active' FOR UPDATE`);
  return rows.rows[0] ? runDto(rows.rows[0]) : null;
}
const includesDate = (run: ProcurementRun | null, date: string | undefined) => Boolean(run && date && date >= run.startOn && date <= run.endOn);
async function checkMealLimit(context: HouseholdContext, run: { startOn: string; endOn: string }, excludingId?: string, additional = 0) {
  const count = await query(context, `SELECT count(*) AS count FROM planning_meals WHERE scheduled_on BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR id<>$3)`, [run.startOn, run.endOn, excludingId ?? null]);
  if (Number(count.rows[0].count) + additional > 1000) throw new ValidationError("A procurement run can include at most 1000 meals.");
}
async function invalidateRun(context: HouseholdContext, run: ProcurementRun | null, oldDate?: string, newDate?: string) {
  if (run && (includesDate(run, oldDate) || includesDate(run, newDate))) {
    await query(context, "UPDATE planning_procurement_runs SET revision=revision+1,updated_at=$1 WHERE id=$2", [now(), run.id]);
  }
}

const MEAL_SELECT = `SELECT m.*,m.scheduled_on::text AS scheduled_date,l.recipe_ingredient_id AS line_id,l.ingredient_id AS line_ingredient_id,
  l.ingredient_name AS line_name,l.quantity AS line_quantity,l.unit AS line_unit,l.note AS line_note
  FROM planning_meals m LEFT JOIN planning_meal_ingredients l ON l.household_id=m.household_id AND l.meal_id=m.id`;
function mealsDto(rows: DatabaseRow[]): PlannedMeal[] {
  const meals = new Map<string, PlannedMeal>();
  for (const row of rows) {
    const id = String(row.id);
    let meal = meals.get(id);
    if (!meal) {
      meal = { id, scheduledOn: String(row.scheduled_date), targetServings: quantityDecimal(parseServings(String(row.target_servings))), revision: Number(row.revision),
        recipeSnapshot: { schemaVersion: 1, recipeId: String(row.recipe_id), recipeRevision: Number(row.recipe_revision), title: String(row.title),
          baseServings: quantityDecimal(parseServings(String(row.base_servings))), instructions: String(row.instructions), sourceUrl: row.source_url == null ? null : String(row.source_url), ingredients: [] },
        createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
      meals.set(id, meal);
    }
    if (row.line_id != null) (meal.recipeSnapshot.ingredients as Array<PlannedMeal["recipeSnapshot"]["ingredients"][number]>).push({
      id: String(row.line_id), ingredientId: String(row.line_ingredient_id), ingredientName: String(row.line_name),
      quantity: row.line_quantity == null ? null : quantityDecimal(parseRecipeQuantity(String(row.line_quantity))),
      unit: row.line_unit == null ? null : recipeUnit(row.line_unit), note: String(row.line_note)
    });
  }
  return [...meals.values()];
}

export async function fetchPlannedMeals(context: HouseholdContext, from: unknown, to: unknown): Promise<PlannedMeal[]> {
  const range = planningRange(from, to);
  return mealsDto((await query(context, `${MEAL_SELECT} WHERE m.scheduled_on BETWEEN $1::date AND $2::date ORDER BY m.scheduled_on,m.created_at,m.id,l.sort_order`, [range.start, range.end])).rows);
}
export async function getPlannedMeal(context: HouseholdContext, id: string): Promise<PlannedMeal | null> {
  return mealsDto((await query(context, `${MEAL_SELECT} WHERE m.id=$1 ORDER BY l.sort_order`, [planningId(id)])).rows)[0] ?? null;
}

function checkScale(recipe: { ingredients: readonly RecipeIngredient[]; baseServings: string }, target: string) {
  try { for (const line of recipe.ingredients) if (line.quantity !== null && line.unit !== null) scaleRecipeQuantity(line.quantity, line.unit, recipe.baseServings, target); }
  catch (error) { throw new ValidationError((error as Error).message); }
}
async function writeSnapshot(context: HouseholdContext, id: string, recipe: Recipe) {
  const definitions = (await query(context, "SELECT id,dimension FROM planning_ingredients WHERE id=ANY($1::uuid[])", [recipe.ingredients.map(line => line.ingredientId)])).rows;
  await query(context, "DELETE FROM planning_meal_ingredients WHERE meal_id=$1", [id]);
  for (const [index, line] of recipe.ingredients.entries()) {
    const dimension = definitions.find(row => row.id === line.ingredientId)?.dimension;
    if (!dimension) throw new ValidationError("A snapshot ingredient no longer exists.");
    await query(context, `INSERT INTO planning_meal_ingredients (id,household_id,meal_id,recipe_ingredient_id,ingredient_id,dimension,ingredient_name,sort_order,quantity,unit,note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [randomUUID(), context.householdId, id, line.id, line.ingredientId, dimension, line.ingredientName, index, line.quantity, line.unit, line.note]);
  }
}

export async function createPlannedMeal(context: HouseholdContext, value: unknown): Promise<PlannedMeal | null> {
  const input = validateMealInput(value);
  await lockPlanningMutation(context);
  const run = await lockActiveRun(context);
  const recipe = await getRecipe(context, input.recipeId);
  if (!recipe) return null;
  if (recipe.archived) throw new PlanningConflictError("Restore this recipe before planning a new meal.");
  checkScale(recipe, input.targetServings);
  if (run && includesDate(run, input.scheduledOn)) await checkMealLimit(context, run, undefined, 1);
  const id = randomUUID(), timestamp = now();
  await query(context, `INSERT INTO planning_meals (id,household_id,recipe_id,scheduled_on,target_servings,recipe_revision,title,base_servings,instructions,source_url,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`, [id, context.householdId, recipe.id, input.scheduledOn, input.targetServings, recipe.revision, recipe.title, recipe.baseServings, recipe.instructions, recipe.sourceUrl, timestamp]);
  await writeSnapshot(context, id, recipe);
  await invalidateRun(context, run, undefined, input.scheduledOn);
  return getPlannedMeal(context, id);
}

export async function updatePlannedMeal(context: HouseholdContext, id: string, value: unknown): Promise<PlannedMeal | null> {
  id = planningId(id);
  const input = validateMealUpdate(value);
  await lockPlanningMutation(context);
  const run = await lockActiveRun(context);
  const current = (await query(context, "SELECT revision FROM planning_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== input.revision) throw new PlanningConflictError();
  const meal = (await getPlannedMeal(context, id))!;
  const date = input.scheduledOn ?? meal.scheduledOn, target = input.targetServings ?? meal.targetServings;
  checkScale(meal.recipeSnapshot, target);
  if (run && includesDate(run, date)) await checkMealLimit(context, run, id, 1);
  await query(context, "UPDATE planning_meals SET scheduled_on=$1,target_servings=$2,revision=revision+1,updated_at=$3 WHERE id=$4", [date, target, now(), id]);
  await invalidateRun(context, run, meal.scheduledOn, date);
  return getPlannedMeal(context, id);
}

export async function refreshPlannedMeal(context: HouseholdContext, id: string, value: unknown): Promise<PlannedMeal | null> {
  id = planningId(id);
  const payload = planningObject(value, ["expected_revision", "expected_recipe_revision"]);
  const revision = expectedRevision(payload.expected_revision), recipeRevision = expectedRevision(payload.expected_recipe_revision);
  await lockPlanningMutation(context);
  const run = await lockActiveRun(context);
  const current = (await query(context, "SELECT revision FROM planning_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  const meal = (await getPlannedMeal(context, id))!;
  const recipe = await getRecipe(context, meal.recipeSnapshot.recipeId);
  if (!recipe || recipe.revision !== recipeRevision) throw new PlanningConflictError("The recipe changed. Review its current version before refreshing.");
  if (recipe.archived) throw new PlanningConflictError("Restore this recipe before refreshing its snapshot.");
  checkScale(recipe, meal.targetServings);
  await query(context, `UPDATE planning_meals SET recipe_revision=$1,title=$2,base_servings=$3,instructions=$4,source_url=$5,revision=revision+1,updated_at=$6 WHERE id=$7`,
    [recipe.revision, recipe.title, recipe.baseServings, recipe.instructions, recipe.sourceUrl, now(), id]);
  await writeSnapshot(context, id, recipe);
  await invalidateRun(context, run, meal.scheduledOn);
  return getPlannedMeal(context, id);
}

export async function deletePlannedMeal(context: HouseholdContext, id: string, value: unknown): Promise<boolean> {
  id = planningId(id);
  const revision = expectedRevision(planningObject(value, ["expected_revision"]).expected_revision);
  await lockPlanningMutation(context);
  const run = await lockActiveRun(context);
  const current = (await query(context, "SELECT revision,scheduled_on::text AS scheduled_date FROM planning_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return false;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  await query(context, "DELETE FROM planning_meals WHERE id=$1", [id]);
  await invalidateRun(context, run, String(current.scheduled_date));
  return true;
}

async function requireList(context: HouseholdContext, id: number) {
  if (!(await query(context, "SELECT id FROM shopping_lists WHERE id=$1 FOR UPDATE", [id])).rows.length) throw new ValidationError("Choose an existing shopping list in this household.");
}
export async function createProcurementRun(context: HouseholdContext, value: unknown): Promise<ProcurementRun> {
  const input = validateRunInput(value);
  planningRange(input.startOn, input.endOn);
  await lockPlanningMutation(context);
  if (await lockActiveRun(context)) throw new PlanningConflictError("This household already has an active procurement run.");
  await requireList(context, input.shoppingListId!);
  await checkMealLimit(context, { startOn: input.startOn!, endOn: input.endOn! });
  const id = randomUUID(), timestamp = now();
  await query(context, "INSERT INTO planning_procurement_runs (id,household_id,start_on,end_on,shopping_list_id,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6)",
    [id, context.householdId, input.startOn, input.endOn, input.shoppingListId, timestamp]);
  return runDto((await query(context, `${RUN_SELECT} WHERE r.id=$1`, [id])).rows[0]);
}

export async function updateProcurementRun(context: HouseholdContext, id: string, value: unknown): Promise<ProcurementRun | null> {
  id = planningId(id);
  const input = validateRunInput(value, true);
  await lockPlanningMutation(context);
  const current = (await query(context, `${RUN_SELECT} WHERE r.id=$1 FOR UPDATE`, [id])).rows[0];
  if (!current) return null;
  const run = runDto(current);
  if (run.status !== "active" || run.revision !== input.revision) throw new PlanningConflictError();
  const start = input.startOn ?? run.startOn, end = input.endOn ?? run.endOn;
  planningRange(start, end);
  await requireList(context, input.shoppingListId ?? run.shoppingListId!);
  if (input.shoppingListId !== undefined && input.shoppingListId !== run.shoppingListId &&
      (await query(context, "SELECT id FROM shopping_list_items WHERE run_id=$1 LIMIT 1", [id])).rows.length) throw new PlanningConflictError("The target list cannot change after this run generated shopping items.");
  await checkMealLimit(context, { startOn: start, endOn: end });
  await query(context, "UPDATE planning_procurement_runs SET start_on=$1,end_on=$2,shopping_list_id=$3,revision=revision+1,updated_at=$4 WHERE id=$5", [start, end, input.shoppingListId ?? run.shoppingListId, now(), id]);
  return runDto((await query(context, `${RUN_SELECT} WHERE r.id=$1`, [id])).rows[0]);
}

export async function finishProcurementRun(context: HouseholdContext, id: string, value: unknown, status: "closed" | "cancelled"): Promise<ProcurementRun | null> {
  id = planningId(id);
  const flag = status === "closed" ? "inventory_reconciled" : "remove_open_generated";
  const payload = planningObject(value, ["expected_revision", flag]);
  const revision = expectedRevision(payload.expected_revision);
  if (payload[flag] !== true) throw new ValidationError(`${flag} must be explicitly confirmed.`);
  await lockPlanningMutation(context);
  const current = (await query(context, `${RUN_SELECT} WHERE r.id=$1 FOR UPDATE`, [id])).rows[0];
  if (!current) return null;
  if (current.status !== "active" || Number(current.revision) !== revision) throw new PlanningConflictError();
  const open = await query(context, "SELECT id FROM shopping_list_items WHERE run_id=$1 AND NOT is_checked FOR UPDATE", [id]);
  if (status === "closed" && open.rows.length) throw new PlanningConflictError("Resolve all open generated shopping items or explicitly cancel the run.");
  if (status === "cancelled") {
    const affected = await query(context, "DELETE FROM shopping_list_items WHERE run_id=$1 AND NOT is_checked RETURNING shopping_list_id", [id]);
    for (const row of affected.rows) await query(context, "UPDATE shopping_lists SET updated_at=$1 WHERE id=$2", [now(), row.shopping_list_id]);
  }
  await query(context, "UPDATE planning_procurement_runs SET status=$1,revision=revision+1,updated_at=$2 WHERE id=$3", [status, now(), id]);
  return runDto((await query(context, `${RUN_SELECT} WHERE r.id=$1`, [id])).rows[0]);
}
