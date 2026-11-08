import type { QuantityUnit } from "@/lib/quantities";

// Untrusted provider data is a suggestion, never an existing ingredient identity.
export type ImportedRecipeLine = {
  original: string;
  name: string;
  quantity: string | null;
  unit: QuantityUnit | null;
};
export type ImportedRecipe = {
  title: string;
  baseServings: string | null;
  originalYield: string;
  instructions: string;
  attribution: string;
  ingredients: ImportedRecipeLine[];
  warnings: string[];
};
export type RecipeImportPreview = {
  sourceUrl: string;
  recipes: ImportedRecipe[];
  warnings: string[];
};
