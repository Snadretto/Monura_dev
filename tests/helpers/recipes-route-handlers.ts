import type { NextRequest, NextResponse } from "next/server";
import * as book from "@/app/api/recipes/route";
import * as old_book from "@/app/api/planning/recipes/route";
import * as recipe from "@/app/api/recipes/[id]/route";
import * as old_recipe from "@/app/api/planning/recipes/[id]/route";
import * as ingredients from "@/app/api/recipes/ingredients/route";
import * as old_ingredients from "@/app/api/planning/ingredients/route";
import * as ingredient from "@/app/api/recipes/ingredients/[id]/route";
import * as old_ingredient from "@/app/api/planning/ingredients/[id]/route";
import * as meals from "@/app/api/recipes/meals/route";
import * as old_meals from "@/app/api/planning/meals/route";
import * as meal from "@/app/api/recipes/meals/[id]/route";
import * as old_meal from "@/app/api/planning/meals/[id]/route";
import * as refresh from "@/app/api/recipes/meals/[id]/refresh-recipe/route";
import * as old_refresh from "@/app/api/planning/meals/[id]/refresh-recipe/route";
import * as starters from "@/app/api/recipes/starter-recipes/route";
import * as old_starters from "@/app/api/planning/starter-recipes/route";
import * as preview from "@/app/api/recipes/import/route";
import * as old_preview from "@/app/api/planning/recipe-import/route";
import * as confirm from "@/app/api/recipes/import/confirm/route";
import * as old_confirm from "@/app/api/planning/recipe-import/confirm/route";
import * as stock from "@/app/api/recipes/pantry-stock/route";
import * as old_stock from "@/app/api/planning/pantry-stock/route";
import * as link from "@/app/api/recipes/ingredients/[id]/pantry-link/route";
import * as old_link from "@/app/api/planning/ingredients/[id]/pantry-link/route";
export type RecipeHandler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<NextResponse>;
export const recipeRoutePairs = [
  { path: "/api/recipes/pantry-stock", legacyPath: "/api/planning/pantry-stock", canonical: stock, legacy: old_stock },
  { path: "/api/recipes/ingredients/[id]/pantry-link", legacyPath: "/api/planning/ingredients/[id]/pantry-link", canonical: link, legacy: old_link },
  { path: "/api/recipes", legacyPath: "/api/planning/recipes", canonical: book, legacy: old_book },
  { path: "/api/recipes/[id]", legacyPath: "/api/planning/recipes/[id]", canonical: recipe, legacy: old_recipe },
  { path: "/api/recipes/ingredients", legacyPath: "/api/planning/ingredients", canonical: ingredients, legacy: old_ingredients },
  { path: "/api/recipes/ingredients/[id]", legacyPath: "/api/planning/ingredients/[id]", canonical: ingredient, legacy: old_ingredient },
  { path: "/api/recipes/meals", legacyPath: "/api/planning/meals", canonical: meals, legacy: old_meals },
  { path: "/api/recipes/meals/[id]", legacyPath: "/api/planning/meals/[id]", canonical: meal, legacy: old_meal },
  { path: "/api/recipes/meals/[id]/refresh-recipe", legacyPath: "/api/planning/meals/[id]/refresh-recipe", canonical: refresh, legacy: old_refresh },
  { path: "/api/recipes/starter-recipes", legacyPath: "/api/planning/starter-recipes", canonical: starters, legacy: old_starters },
  { path: "/api/recipes/import", legacyPath: "/api/planning/recipe-import", canonical: preview, legacy: old_preview },
  { path: "/api/recipes/import/confirm", legacyPath: "/api/planning/recipe-import/confirm", canonical: confirm, legacy: old_confirm },
] as const;
export const recipeHttpMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
