import type { QuantityUnit } from "@/lib/quantities";
import type { PlanningIngredient } from "@/lib/types";

export type StarterIngredient = { id: string; name: string; unit: QuantityUnit };
export type StarterRecipe = {
  id: string; version: number; title: string; category: string; baseServings: string;
  yieldNote: string; instructions: string; sourceUrl: string;
  ingredients: { ingredientId: string; quantity: string | null; unit: QuantityUnit | null; note: string }[];
};
export type StarterCatalog = {
  version: number; recipes: StarterRecipe[]; ingredients: StarterIngredient[];
  imported: { templateId: string; templateVersion: number; recipeId: string }[];
  links: { templateId: string; ingredientId: string }[];
  householdIngredients: PlanningIngredient[];
};
export type StarterResolution = { template_ingredient_id: string } & (
  { ingredient_id: string; expected_revision: number } | { name: string }
);
export type StarterImportResult = { added: number; skipped: number; recipeIds: string[] };
