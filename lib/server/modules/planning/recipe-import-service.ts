import { areQuantityUnitsCompatible } from "@/lib/quantities";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import { fetchRecipePage, recipeFetchUrl } from "./recipe-url-fetch";
import { parseRecipePage } from "./recipe-import-parser";
import { expectedRevision, planningId, planningObject, planningText, recipeUnit, validateRecipeInput } from "./recipe-validation";
import { createPlanningIngredient, createRecipe, getPlanningIngredient } from "./recipe-service";
import { lockPlanningMutation } from "./mutation-lock";

let fetching = 0;
export function previewRecipeUrlImport(context: HouseholdContext, value: unknown, signal?: AbortSignal) {
  return withHouseholdOperation(context, "planning", async () => {
    const payload = planningObject(value, ["url"]);
    if (fetching >= 4) throw new ValidationError("Recipe imports are busy. Try again shortly.");
    fetching++;
    try {
      const page = await fetchRecipePage(payload.url, signal);
      signal?.throwIfAborted();
      return parseRecipePage(page.html, page.sourceUrl);
    } finally { fetching--; }
  });
}

// The caller's household transaction owns atomic rollback, including new ingredients.
// No provider requests or Pantry/shopping work takes place during confirmation.
export async function saveImportedRecipe(context: HouseholdContext, value: unknown) {
  const payload = planningObject(value, ["reviewed", "title", "base_servings", "instructions", "source_url", "attribution", "ingredients"]);
  if (payload.reviewed !== true) throw new ValidationError("Review the source, servings, instructions and every ingredient before saving.");
  const source = recipeFetchUrl(payload.source_url).href;
  const attribution = planningText(payload.attribution, "attribution", 500, true);
  const preparation = planningText(payload.instructions, "instructions", 18000, true);
  if (!Array.isArray(payload.ingredients) || payload.ingredients.length < 1 || payload.ingredients.length > 200) throw new ValidationError("Use between 1 and 200 ingredient rows.");
  const choices = payload.ingredients.map(value => {
    const row = planningObject(value, ["ingredient_id", "expected_revision", "name", "preferred_unit", "quantity", "unit", "note"]);
    const existing = row.ingredient_id !== undefined;
    if (existing && ("name" in row || "preferred_unit" in row) || !existing && "expected_revision" in row) throw new ValidationError("Choose an existing ingredient or explicitly name a new one.");
    return { ingredientId: existing ? planningId(row.ingredient_id) : null,
      revision: existing ? expectedRevision(row.expected_revision) : null,
      name: existing ? "" : planningText(row.name, "ingredient name", 120, true),
      preferredUnit: existing ? null : recipeUnit(row.preferred_unit),
      quantity: row.quantity, unit: row.unit, note: row.note ?? "" };
  });
  // Reuse the full existing recipe validator before the first write.
  const input = validateRecipeInput({ title: payload.title, base_servings: payload.base_servings,
    instructions: `${preparation}\n\nSource attribution: ${attribution}`, source_url: source,
    ingredients: choices.map(row => ({ ingredient_id: row.ingredientId || "00000000-0000-4000-8000-000000000001", quantity: row.quantity, unit: row.unit, note: row.note })) });
  await lockPlanningMutation(context);
  const created = new Map<string, Awaited<ReturnType<typeof createPlanningIngredient>>>();
  for (let index = 0; index < choices.length; index++) {
    const choice = choices[index], line = input.ingredients[index];
    let ingredient;
    if (choice.ingredientId) {
      ingredient = await getPlanningIngredient(context, choice.ingredientId);
      if (!ingredient || ingredient.revision !== choice.revision) throw new PlanningConflictError("An ingredient changed or is unavailable. Refresh ingredient choices and review your draft.");
    } else {
      const key = choice.name.toLowerCase();
      ingredient = created.get(key);
      if (!ingredient) {
        ingredient = await createPlanningIngredient(context, { name: choice.name, unit: choice.preferredUnit });
        created.set(key, ingredient);
      } else if (!areQuantityUnitsCompatible(ingredient.unit, choice.preferredUnit!)) throw new ValidationError("Repeated new ingredient names need compatible units.");
    }
    if (line.unit !== null && !areQuantityUnitsCompatible(ingredient.unit, line.unit)) throw new ValidationError("Choose a compatible ingredient unit.");
    line.ingredient_id = ingredient.id;
  }
  return createRecipe(context, input);
}
