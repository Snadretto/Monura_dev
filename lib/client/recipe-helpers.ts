import {
  areQuantityUnitsCompatible, convertQuantity, parseRecipeQuantity, parseServings,
  quantityDisplay, quantityUnitDefinition, scaleRecipeQuantity, type QuantityUnit
} from "@/lib/quantities";
import type { PlanningIngredient, Recipe, RecipeIngredient } from "@/lib/types";

export const RECIPE_UNITS: QuantityUnit[] = ["g", "kg", "ml", "l", "pcs"];
export type RecipeDraftLine = {
  key: number;
  ingredientId: string;
  quantity: string;
  unit: QuantityUnit;
  unquantified: boolean;
  note: string;
};
export type RecipeDraft = {
  title: string;
  baseServings: string;
  instructions: string;
  sourceUrl: string;
  lines: RecipeDraftLine[];
};

export function emptyRecipeLine(key: number): RecipeDraftLine {
  return { key, ingredientId: "", quantity: "", unit: "g", unquantified: false, note: "" };
}

export function recipeDraft(recipe: Recipe | null): RecipeDraft {
  return recipe ? {
    title: recipe.title, baseServings: recipe.baseServings, instructions: recipe.instructions,
    sourceUrl: recipe.sourceUrl || "",
    lines: recipe.ingredients.map((line, key) => ({
      key, ingredientId: line.ingredientId, quantity: line.quantity || "",
      unit: line.unit || "g", unquantified: line.quantity === null, note: line.note
    }))
  } : { title: "", baseServings: "2", instructions: "", sourceUrl: "", lines: [emptyRecipeLine(0)] };
}

export function recipeDraftPayload(draft: RecipeDraft, ingredients: PlanningIngredient[]) {
  if (!draft.title.trim()) throw new Error("Enter a recipe title.");
  parseServings(draft.baseServings);
  if (draft.lines.length < 1 || draft.lines.length > 200) throw new Error("Use between 1 and 200 ingredient rows.");
  if (draft.sourceUrl.trim()) {
    let source: URL;
    try { source = new URL(draft.sourceUrl.trim()); }
    catch { throw new Error("Enter a complete HTTP or HTTPS source URL."); }
    if (!["http:", "https:"].includes(source.protocol) || source.username || source.password) {
      throw new Error("Use an HTTP or HTTPS source URL without user information.");
    }
  }
  return {
    title: draft.title.trim(), base_servings: draft.baseServings,
    instructions: draft.instructions, source_url: draft.sourceUrl.trim() || null,
    ingredients: draft.lines.map((line, index) => {
      const ingredient = ingredients.find(entry => entry.id === line.ingredientId);
      if (!ingredient) throw new Error(`Choose an ingredient for row ${index + 1}.`);
      if (line.unquantified) {
        if (!line.note.trim()) throw new Error(`Add a note for unquantified ingredient ${index + 1}.`);
      } else {
        parseRecipeQuantity(line.quantity);
        if (!areQuantityUnitsCompatible(ingredient.unit, line.unit)) throw new Error(`Choose a compatible unit for row ${index + 1}.`);
      }
      return { ingredient_id: line.ingredientId, quantity: line.unquantified ? null : line.quantity,
        unit: line.unquantified ? null : line.unit, note: line.note };
    })
  };
}

export function scaledRecipeAmount(line: RecipeIngredient, base: string, target: string): string {
  if (line.quantity === null || line.unit === null) return "Manual check";
  const amount = scaleRecipeQuantity(line.quantity, line.unit, base, target);
  return `${quantityDisplay(convertQuantity(amount, quantityUnitDefinition(line.unit).baseUnit, line.unit))} ${line.unit}`;
}
