import catalogData from "@/lib/recipe-catalog/swiss-starter-catalog.json";
import { areQuantityUnitsCompatible } from "@/lib/quantities";
import type { StarterCatalog, StarterRecipe, StarterIngredient, StarterImportResult } from "@/lib/planning-starters";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { lockPlanningMutation } from "./mutation-lock";
import { createPlanningIngredient, createRecipe, fetchPlanningIngredients } from "./recipe-service";
import { expectedRevision, planningId, planningObject, planningText } from "./recipe-validation";

// Shipped content only. No external requests or automatic household seeding.
export const SWISS_STARTER_CATALOG = catalogData as {
  version: number; recipes: StarterRecipe[]; ingredients: StarterIngredient[];
};
const query = (context: HouseholdContext, sql: string, values: readonly unknown[] = []) =>
  queryHouseholdDatabase(context, "planning", sql, values);

export async function fetchStarterCatalog(context: HouseholdContext): Promise<StarterCatalog> {
  const imported = (await query(context, "SELECT template_id,template_version,recipe_id FROM planning_starter_recipe_imports ORDER BY template_id")).rows;
  const links = (await query(context, "SELECT template_id,ingredient_id FROM planning_starter_ingredient_links ORDER BY template_id")).rows;
  return { ...SWISS_STARTER_CATALOG,
    imported: imported.map(row => ({ templateId: String(row.template_id), templateVersion: Number(row.template_version), recipeId: String(row.recipe_id) })),
    links: links.map(row => ({ templateId: String(row.template_id), ingredientId: String(row.ingredient_id) })),
    householdIngredients: await fetchPlanningIngredients(context)
  };
}

export async function importStarterRecipes(context: HouseholdContext, value: unknown): Promise<StarterImportResult> {
  const payload = planningObject(value, ["catalog_version", "template_ids", "resolutions"]);
  if (payload.catalog_version !== SWISS_STARTER_CATALOG.version) throw new PlanningConflictError("The starter catalog changed. Reopen the selection and try again.");
  const ids = payload.template_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > SWISS_STARTER_CATALOG.recipes.length || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== "string" || !SWISS_STARTER_CATALOG.recipes.some(recipe => recipe.id === id))) {
    throw new ValidationError("template_ids must be a non-empty selection of distinct starter recipes.");
  }
  const selected = SWISS_STARTER_CATALOG.recipes.filter(recipe => ids.includes(recipe.id));
  const allowedIngredients = new Set(selected.flatMap(recipe => recipe.ingredients.map(line => line.ingredientId)));
  const resolutions = new Map<string, { ingredientId: string; revision: number } | { name: string }>();
  if (!Array.isArray(payload.resolutions) || payload.resolutions.length > SWISS_STARTER_CATALOG.ingredients.length) {
    throw new ValidationError("resolutions must be an array of ingredient choices.");
  }
  for (const value of payload.resolutions) {
    const row = planningObject(value, ["template_ingredient_id", "ingredient_id", "expected_revision", "name"]);
    const id = planningText(row.template_ingredient_id, "template_ingredient_id", 120, true);
    if (!allowedIngredients.has(id) || resolutions.has(id)) throw new ValidationError("Ingredient choices must belong to the selection and be distinct.");
    if ("ingredient_id" in row && !("name" in row)) {
      resolutions.set(id, { ingredientId: planningId(row.ingredient_id), revision: expectedRevision(row.expected_revision) });
    } else if ("name" in row && !("ingredient_id" in row) && !("expected_revision" in row)) {
      resolutions.set(id, { name: planningText(row.name, "name", 120, true) });
    } else throw new ValidationError("Choose an existing ingredient with its revision, or a name for a new ingredient.");
  }

  // The existing household-wide Planning mutation lock also serializes edits,
  // archives and concurrent imports. Everything commits in the caller's transaction.
  await lockPlanningMutation(context);
  const catalog = await fetchStarterCatalog(context);
  const alreadyAdded = new Set(catalog.imported.map(row => row.templateId));
  const pending = selected.filter(recipe => !alreadyAdded.has(recipe.id));
  const needed = new Set(pending.flatMap(recipe => recipe.ingredients.map(line => line.ingredientId)));
  const ingredientIds = new Map<string, string>();
  for (const definition of catalog.ingredients.filter(ingredient => needed.has(ingredient.id))) {
    const link = catalog.links.find(row => row.templateId === definition.id);
    const linked = catalog.householdIngredients.find(row => row.id === link?.ingredientId);
    if (linked && areQuantityUnitsCompatible(linked.unit, definition.unit)) {
      ingredientIds.set(definition.id, linked.id);
      continue;
    }
    const choice = resolutions.get(definition.id);
    let ingredient;
    if (choice && "ingredientId" in choice) {
      ingredient = catalog.householdIngredients.find(row => row.id === choice.ingredientId);
      if (!ingredient || ingredient.revision !== choice.revision || !areQuantityUnitsCompatible(ingredient.unit, definition.unit)) {
        throw new PlanningConflictError(`Review the ingredient choice for ${definition.name}; it is missing, changed or has an incompatible unit.`);
      }
    } else {
      const name = choice && "name" in choice ? choice.name : definition.name;
      // Name equality never implicitly binds a household ingredient.
      if (catalog.householdIngredients.some(row => row.name.toLowerCase() === name.toLowerCase())) {
        throw new PlanningConflictError(`Choose explicitly how to use the existing ingredient ${name}, or give the new ingredient a different name.`);
      }
      ingredient = await createPlanningIngredient(context, { name, unit: definition.unit });
      catalog.householdIngredients.push(ingredient);
    }
    ingredientIds.set(definition.id, ingredient.id);
    await query(context, `INSERT INTO planning_starter_ingredient_links (household_id,template_id,ingredient_id)
      VALUES ($1,$2,$3) ON CONFLICT (household_id,template_id) DO UPDATE SET ingredient_id=EXCLUDED.ingredient_id`,
    [context.householdId, definition.id, ingredient.id]);
  }
  const recipeIds: string[] = [];
  for (const template of pending) {
    const recipe = await createRecipe(context, { title: template.title, base_servings: template.baseServings,
      instructions: template.instructions, source_url: template.sourceUrl,
      ingredients: template.ingredients.map(line => ({ ingredient_id: ingredientIds.get(line.ingredientId),
        quantity: line.quantity, unit: line.unit, note: line.note })) });
    await query(context, `INSERT INTO planning_starter_recipe_imports (household_id,template_id,template_version,recipe_id) VALUES ($1,$2,$3,$4)`,
      [context.householdId, template.id, template.version, recipe.id]);
    recipeIds.push(recipe.id);
  }
  return { added: pending.length, skipped: selected.length - pending.length, recipeIds };
}
