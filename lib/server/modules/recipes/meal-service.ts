import { randomUUID } from "node:crypto";
import { parseRecipeQuantity, parseServings, quantityDecimal, quantityUnitDefinition, scaleRecipeQuantity } from "@/lib/quantities";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import type { DatabaseRow } from "@/lib/server/db";
import type { PlannedMeal, Recipe, RecipeIngredient } from "@/lib/types";
import { getRecipe } from "./recipe-service";
import { lockRecipesMutation } from "./mutation-lock";
import { expectedRevision, planningId, planningObject, recipeUnit } from "@/lib/server/recipe-input";
import { planningRange, validateMealInput, validateMealUpdate } from "@/lib/server/recipe-meal-input";
import { checkCoordinatedMealLimit } from "./integration-service";
import type { AuthorizedActiveRun } from "@/lib/server/integrations/recipes-proofs";

function query<T extends DatabaseRow = DatabaseRow>(context: HouseholdContext, sql: string, params: readonly unknown[] = []) {
  return queryHouseholdDatabase<T>(context, "recipes", sql, params);
}
const now = () => new Date().toISOString();
const MEAL_SELECT = `SELECT m.*,m.scheduled_on::text AS scheduled_date,l.recipe_ingredient_id AS line_id,l.ingredient_id AS line_ingredient_id,
  l.ingredient_name AS line_name,l.quantity AS line_quantity,l.unit AS line_unit,l.note AS line_note
  FROM recipes_meals m LEFT JOIN recipes_meal_ingredients l ON l.household_id=m.household_id AND l.meal_id=m.id`;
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
  const definitions = (await query(context, "SELECT id,dimension FROM recipes_ingredients WHERE id=ANY($1::uuid[])", [recipe.ingredients.map(line => line.ingredientId)])).rows;
  await query(context, "DELETE FROM recipes_meal_ingredients WHERE meal_id=$1", [id]);
  for (const [index, line] of recipe.ingredients.entries()) {
    const dimension = definitions.find(row => row.id === line.ingredientId)?.dimension;
    if (!dimension) throw new ValidationError("A snapshot ingredient no longer exists.");
    await query(context, `INSERT INTO recipes_meal_ingredients (id,household_id,meal_id,recipe_ingredient_id,ingredient_id,dimension,ingredient_name,sort_order,quantity,unit,note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [randomUUID(), context.householdId, id, line.id, line.ingredientId, dimension, line.ingredientName, index, line.quantity, line.unit, line.note]);
  }
}

export async function createPlannedMeal(context: HouseholdContext, value: unknown, activeRun?: AuthorizedActiveRun): Promise<PlannedMeal | null> {
  const input = validateMealInput(value);
  await lockRecipesMutation(context);
  const recipe = await getRecipe(context, input.recipeId);
  if (!recipe) return null;
  if (recipe.archived) throw new PlanningConflictError("Restore this recipe before planning a new meal.");
  checkScale(recipe, input.targetServings);
  await checkCoordinatedMealLimit(context, input.scheduledOn, undefined, activeRun);
  const id = randomUUID(), timestamp = now();
  await query(context, `INSERT INTO recipes_meals (id,household_id,recipe_id,scheduled_on,target_servings,recipe_revision,title,base_servings,instructions,source_url,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`, [id, context.householdId, recipe.id, input.scheduledOn, input.targetServings, recipe.revision, recipe.title, recipe.baseServings, recipe.instructions, recipe.sourceUrl, timestamp]);
  await writeSnapshot(context, id, recipe);
  return getPlannedMeal(context, id);
}

export async function updatePlannedMeal(context: HouseholdContext, id: string, value: unknown, activeRun?: AuthorizedActiveRun): Promise<PlannedMeal | null> {
  id = planningId(id);
  const input = validateMealUpdate(value);
  await lockRecipesMutation(context);
  const current = (await query(context, "SELECT revision FROM recipes_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== input.revision) throw new PlanningConflictError();
  const meal = (await getPlannedMeal(context, id))!;
  const date = input.scheduledOn ?? meal.scheduledOn, target = input.targetServings ?? meal.targetServings;
  checkScale(meal.recipeSnapshot, target);
  await checkCoordinatedMealLimit(context, date, id, activeRun);
  await query(context, "UPDATE recipes_meals SET scheduled_on=$1,target_servings=$2,revision=revision+1,updated_at=$3 WHERE id=$4", [date, target, now(), id]);
  return getPlannedMeal(context, id);
}

export async function refreshPlannedMeal(context: HouseholdContext, id: string, value: unknown): Promise<PlannedMeal | null> {
  id = planningId(id);
  const payload = planningObject(value, ["expected_revision", "expected_recipe_revision"]);
  const revision = expectedRevision(payload.expected_revision), recipeRevision = expectedRevision(payload.expected_recipe_revision);
  await lockRecipesMutation(context);
  const current = (await query(context, "SELECT revision FROM recipes_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  const meal = (await getPlannedMeal(context, id))!;
  const recipe = await getRecipe(context, meal.recipeSnapshot.recipeId);
  if (!recipe || recipe.revision !== recipeRevision) throw new PlanningConflictError("The recipe changed. Review its current version before refreshing.");
  if (recipe.archived) throw new PlanningConflictError("Restore this recipe before refreshing its snapshot.");
  checkScale(recipe, meal.targetServings);
  await query(context, `UPDATE recipes_meals SET recipe_revision=$1,title=$2,base_servings=$3,instructions=$4,source_url=$5,revision=revision+1,updated_at=$6 WHERE id=$7`,
    [recipe.revision, recipe.title, recipe.baseServings, recipe.instructions, recipe.sourceUrl, now(), id]);
  await writeSnapshot(context, id, recipe);
  return getPlannedMeal(context, id);
}

export async function deletePlannedMeal(context: HouseholdContext, id: string, value: unknown): Promise<boolean> {
  id = planningId(id);
  const revision = expectedRevision(planningObject(value, ["expected_revision"]).expected_revision);
  await lockRecipesMutation(context);
  const current = (await query(context, "SELECT revision,scheduled_on::text AS scheduled_date FROM recipes_meals WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return false;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  await query(context, "DELETE FROM recipes_meals WHERE id=$1", [id]);
  return true;
}
