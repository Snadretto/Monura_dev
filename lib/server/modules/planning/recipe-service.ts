import { randomUUID } from "node:crypto";
import { areQuantityUnitsCompatible, quantityUnitDefinition, quantityDecimal, parseRecipeQuantity, parseServings } from "@/lib/quantities";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import type { DatabaseRow } from "@/lib/server/db";
import type { PlanningIngredient, Recipe, RecipeIngredient, RecipeSnapshot } from "@/lib/types";
import {
  expectedRevision, planningId, planningObject, planningText, recipeSearchFilters, recipeUnit,
  validateRecipeInput, validateRecipeUpdate, type RecipeLineInput
} from "./recipe-validation";
import { lockPlanningMutation as lockMutation } from "./mutation-lock";

function query<T extends DatabaseRow = DatabaseRow>(context: HouseholdContext, sql: string, params: readonly unknown[] = []) {
  return queryHouseholdDatabase<T>(context, "planning", sql, params);
}

function timestamp(): string { return new Date().toISOString(); }
function pattern(value: string): string { return `%${value.replace(/[\\%_]/g, "\\$&")}%`; }

function ingredientDto(row: DatabaseRow): PlanningIngredient {
  return {
    id: String(row.id), name: String(row.name), unit: recipeUnit(row.unit), revision: Number(row.revision),
    pantryStandardItemId: row.pantry_standard_item_id == null ? null : Number(row.pantry_standard_item_id),
    pantryReferenceId: row.pantry_reference_id == null ? null : String(row.pantry_reference_id),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

export async function fetchPlanningIngredients(context: HouseholdContext, search = ""): Promise<PlanningIngredient[]> {
  const text = planningText(search, "search", 120);
  const rows = await query(context, "SELECT * FROM planning_ingredients WHERE name ILIKE $1 ORDER BY LOWER(name), id", [pattern(text)]);
  return rows.rows.map(ingredientDto);
}

export async function getPlanningIngredient(context: HouseholdContext, id: string): Promise<PlanningIngredient | null> {
  const result = await query(context, "SELECT * FROM planning_ingredients WHERE id = $1", [planningId(id)]);
  return result.rows[0] ? ingredientDto(result.rows[0]) : null;
}

async function checkIngredientName(context: HouseholdContext, name: string, exceptId: string | null = null): Promise<void> {
  const result = await query(context, "SELECT id FROM planning_ingredients WHERE LOWER(name) = LOWER($1) AND ($2::uuid IS NULL OR id <> $2)", [name, exceptId]);
  if (result.rows.length) throw new PlanningConflictError("An ingredient with this name already exists in this household.");
}

export async function createPlanningIngredient(context: HouseholdContext, value: unknown): Promise<PlanningIngredient> {
  const payload = planningObject(value, ["name", "unit"]);
  const name = planningText(payload.name, "name", 120, true), unit = recipeUnit(payload.unit);
  await lockMutation(context);
  await checkIngredientName(context, name);
  const now = timestamp();
  const result = await query(context, `INSERT INTO planning_ingredients
    (id, household_id, name, unit, dimension, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING *`,
  [randomUUID(), context.householdId, name, unit, quantityUnitDefinition(unit).dimension, now]);
  return ingredientDto(result.rows[0]);
}

export async function updatePlanningIngredient(context: HouseholdContext, id: string, value: unknown): Promise<PlanningIngredient | null> {
  id = planningId(id);
  const payload = planningObject(value, ["expected_revision", "name", "unit"]);
  const revision = expectedRevision(payload.expected_revision);
  const name = "name" in payload ? planningText(payload.name, "name", 120, true) : undefined;
  const unit = "unit" in payload ? recipeUnit(payload.unit) : undefined;
  if (name === undefined && unit === undefined) throw new ValidationError("Provide at least one field to update.");
  await lockMutation(context);
  const current = (await query(context, "SELECT * FROM planning_ingredients WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  if (name !== undefined) await checkIngredientName(context, name, id);
  if (unit !== undefined && !areQuantityUnitsCompatible(String(current.unit), unit)) {
    const used = await query(context, "SELECT id FROM planning_recipe_ingredients WHERE ingredient_id=$1 UNION ALL SELECT id FROM planning_meal_ingredients WHERE ingredient_id=$1 UNION ALL SELECT ingredient_id FROM shopping_list_items WHERE ingredient_id=$1 LIMIT 1", [id]);
    if (used.rows.length) throw new PlanningConflictError("This ingredient is used by recipes or planned meals. Create a new ingredient for a different dimension.");
  }
  const result = await query(context, `UPDATE planning_ingredients SET name=$1, unit=$2, dimension=$3,
    revision=revision+1, updated_at=$4 WHERE id=$5 RETURNING *`,
  [name ?? current.name, unit ?? current.unit, quantityUnitDefinition(unit ?? String(current.unit)).dimension, timestamp(), id]);
  return ingredientDto(result.rows[0]);
}

export async function deletePlanningIngredient(context: HouseholdContext, id: string, value: unknown): Promise<boolean> {
  id = planningId(id);
  const payload = planningObject(value, ["expected_revision"]);
  const revision = expectedRevision(payload.expected_revision);
  await lockMutation(context);
  const current = (await query(context, "SELECT revision FROM planning_ingredients WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return false;
  if (Number(current.revision) !== revision) throw new PlanningConflictError();
  const used = await query(context, "SELECT id FROM planning_recipe_ingredients WHERE ingredient_id=$1 UNION ALL SELECT id FROM planning_meal_ingredients WHERE ingredient_id=$1 UNION ALL SELECT ingredient_id FROM shopping_list_items WHERE ingredient_id=$1 LIMIT 1", [id]);
  if (used.rows.length) throw new PlanningConflictError("This ingredient is used by recipes or planned meals and cannot be deleted.");
  return ((await query(context, "DELETE FROM planning_ingredients WHERE id=$1", [id])).rowCount ?? 0) > 0;
}

// One statement reads a recipe revision and all ordered lines from the same PG
// snapshot. Saved ingredient names are part of that revision, not a live join.
const RECIPE_SELECT = `SELECT r.*, l.id AS line_id, l.ingredient_id AS line_ingredient_id,
  l.ingredient_name AS line_ingredient_name, l.quantity AS line_quantity, l.unit AS line_unit,
  l.note AS line_note FROM planning_recipes r LEFT JOIN planning_recipe_ingredients l
  ON l.household_id=r.household_id AND l.recipe_id=r.id`;

function recipesDto(rows: DatabaseRow[]): Recipe[] {
  const recipes = new Map<string, Recipe>();
  for (const row of rows) {
    const id = String(row.id);
    let recipe = recipes.get(id);
    if (!recipe) {
      recipe = { id, title: String(row.title), baseServings: quantityDecimal(parseServings(String(row.base_servings))),
        instructions: String(row.instructions), sourceUrl: row.source_url == null ? null : String(row.source_url),
        archived: Boolean(row.archived), revision: Number(row.revision), ingredients: [],
        createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
      recipes.set(id, recipe);
    }
    if (row.line_id != null) recipe.ingredients.push({
      id: String(row.line_id), ingredientId: String(row.line_ingredient_id), ingredientName: String(row.line_ingredient_name),
      quantity: row.line_quantity == null ? null : quantityDecimal(parseRecipeQuantity(String(row.line_quantity))),
      unit: row.line_unit == null ? null : recipeUnit(row.line_unit), note: String(row.line_note)
    });
  }
  return [...recipes.values()];
}

export async function fetchRecipes(context: HouseholdContext, filters: { search?: string; archived?: string } = {}): Promise<Recipe[]> {
  const { search, archived } = recipeSearchFilters(filters.search, filters.archived);
  const rows = await query(context, `${RECIPE_SELECT}
    WHERE ($1::boolean IS NULL OR r.archived=$1) AND (r.title ILIKE $2 OR EXISTS (
      SELECT 1 FROM planning_recipe_ingredients s WHERE s.household_id=r.household_id AND s.recipe_id=r.id AND s.ingredient_name ILIKE $2))
    ORDER BY LOWER(r.title), r.id, l.sort_order`, [archived === "all" ? null : archived === "true", pattern(search)]);
  return recipesDto(rows.rows);
}

export async function getRecipe(context: HouseholdContext, id: string): Promise<Recipe | null> {
  const result = await query(context, `${RECIPE_SELECT} WHERE r.id=$1 ORDER BY l.sort_order`, [planningId(id)]);
  return recipesDto(result.rows)[0] ?? null;
}

async function resolveLines(context: HouseholdContext, lines: RecipeLineInput[]): Promise<Array<RecipeLineInput & { ingredientName: string; dimension: string }>> {
  const ids = [...new Set(lines.map(line => line.ingredient_id))];
  const rows = (await query(context, "SELECT id, name, unit, dimension FROM planning_ingredients WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE", [ids])).rows;
  const ingredients = new Map(rows.map(row => [String(row.id), row]));
  return lines.map(line => {
    const ingredient = ingredients.get(line.ingredient_id);
    if (!ingredient) throw new ValidationError("ingredient_id must match an existing ingredient in this household.");
    if (line.unit !== null && !areQuantityUnitsCompatible(String(ingredient.unit), line.unit)) {
      throw new ValidationError("Recipe quantity unit must match the ingredient dimension.");
    }
    return { ...line, ingredientName: String(ingredient.name), dimension: String(ingredient.dimension) };
  });
}

async function writeLines(context: HouseholdContext, recipeId: string, lines: Awaited<ReturnType<typeof resolveLines>>): Promise<void> {
  for (const [index, line] of lines.entries()) {
    await query(context, `INSERT INTO planning_recipe_ingredients
      (id, household_id, recipe_id, ingredient_id, dimension, ingredient_name, sort_order, quantity, unit, note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [randomUUID(), context.householdId, recipeId, line.ingredient_id, line.dimension, line.ingredientName, index, line.quantity, line.unit, line.note]);
  }
}

export async function createRecipe(context: HouseholdContext, value: unknown): Promise<Recipe> {
  const input = validateRecipeInput(value);
  await lockMutation(context);
  const lines = await resolveLines(context, input.ingredients);
  const id = randomUUID(), now = timestamp();
  await query(context, `INSERT INTO planning_recipes
    (id, household_id, title, base_servings, instructions, source_url, created_at, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`, [id, context.householdId, input.title, input.base_servings, input.instructions, input.source_url, now]);
  await writeLines(context, id, lines);
  return (await getRecipe(context, id))!;
}

export async function updateRecipe(context: HouseholdContext, id: string, value: unknown): Promise<Recipe | null> {
  id = planningId(id);
  const input = validateRecipeUpdate(value);
  await lockMutation(context);
  const current = (await query(context, "SELECT * FROM planning_recipes WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (!current) return null;
  if (Number(current.revision) !== input.expected_revision) throw new PlanningConflictError();
  const lines = input.ingredients === undefined ? undefined : await resolveLines(context, input.ingredients);
  await query(context, `UPDATE planning_recipes SET title=$1, base_servings=$2, instructions=$3,
    source_url=$4, archived=$5, revision=revision+1, updated_at=$6 WHERE id=$7`,
  [input.title ?? current.title, input.base_servings ?? current.base_servings, input.instructions ?? current.instructions,
    "source_url" in input ? input.source_url : current.source_url, input.archived ?? current.archived, timestamp(), id]);
  if (lines !== undefined) {
    await query(context, "DELETE FROM planning_recipe_ingredients WHERE recipe_id=$1", [id]);
    await writeLines(context, id, lines);
  }
  return getRecipe(context, id);
}

export async function getRecipeSnapshot(context: HouseholdContext, id: string): Promise<RecipeSnapshot | null> {
  const recipe = await getRecipe(context, id);
  if (!recipe) return null;
  return Object.freeze({ schemaVersion: 1, recipeId: recipe.id, recipeRevision: recipe.revision,
    title: recipe.title, baseServings: recipe.baseServings, instructions: recipe.instructions, sourceUrl: recipe.sourceUrl,
    ingredients: Object.freeze(recipe.ingredients.map((line: RecipeIngredient) => Object.freeze({ ...line }))) });
}
