import { attestOwnerValue, assertOwnerValue } from "@/lib/server/integrations/owner-proof";
import type { AuthorizedPlanningInput, AuthorizedRecipesInput, AuthorizedMealRange, AuthorizedActiveRun } from "@/lib/server/integrations/recipes-proofs";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { fetchPlannedMeals, getPlannedMeal } from "./meal-service";
import { fetchIngredients } from "./recipe-service";
import { planningRange } from "@/lib/server/recipe-meal-input";
import { HouseholdContextError, ValidationError } from "@/lib/server/errors";
import { cookingBookingSource, attestStockBookingSource } from "@/lib/server/integrations/stock-booking-proofs";
import { planningId } from "@/lib/server/recipe-input";

export async function fetchCookingBookingSources(context:HouseholdContext,from:string,to:string) {
  const range=planningRange(from,to);
  const meals=await fetchPlannedMeals(context,range.start,range.end);
  if (meals.length>200) throw new ValidationError("Review at most 200 meals at once; choose a shorter date range.");
  const ingredients=await fetchIngredients(context);
  return meals.map(meal=>cookingBookingSource(meal,ingredients));
}
export async function readCookingBookingSource(context:HouseholdContext,id:string) {
  const meal=await getPlannedMeal(context,planningId(id));
  if (!meal) throw new ValidationError("This planned meal is unavailable. Refresh the week plan.");
  return attestStockBookingSource(context,cookingBookingSource(meal,await fetchIngredients(context)));
}

export async function readRecipesProcurementSource(context: HouseholdContext, base: AuthorizedPlanningInput): Promise<AuthorizedRecipesInput> {
  assertOwnerValue(context, "planning", "recipes-procurement", base.run.id, base);
  const from = base.run.startOn, to = base.run.endOn;
  const count = (await queryHouseholdDatabase(context,"recipes","SELECT count(*) AS count FROM recipes_meals WHERE scheduled_on BETWEEN $1::date AND $2::date",[from,to])).rows[0];
  if (Number(count.count) > 1000) throw new ValidationError("A procurement run can include at most 1000 meals.");
  const meals = await fetchPlannedMeals(context, from, to);
  if (meals.length > 1000) throw new ValidationError("A procurement run can include at most 1000 meals.");
  const ids = new Set([...meals.flatMap(meal => meal.recipeSnapshot.ingredients.map(row => row.ingredientId)), ...base.generated.map(row => row.ingredientId)]);
  const ingredients = (await fetchIngredients(context)).filter(row => ids.has(row.id)).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return attestOwnerValue(context, "recipes", "recipes-procurement", `${base.run.id}:${from}:${to}`, { runId: base.run.id, from, to, meals, ingredients });
}
export async function readRecipeMealRange(context: HouseholdContext, from: string, to: string): Promise<AuthorizedMealRange> {
  const range = planningRange(from, to);
  const count = (await queryHouseholdDatabase(context, "recipes", "SELECT count(*) AS count FROM recipes_meals WHERE scheduled_on BETWEEN $1::date AND $2::date", [range.start,range.end])).rows[0];
  return attestOwnerValue(context, "recipes", "recipes-planning", `${range.start}:${range.end}`, { from: range.start, to: range.end, count: Number(count.count) });
}
export async function checkCoordinatedMealLimit(context: HouseholdContext, date: string, excludingId?: string, proof?: AuthorizedActiveRun) {
  if (!context.availableModuleIds.includes("planning")) return;
  if (!proof) throw new HouseholdContextError();
  const { run } = assertOwnerValue(context, "planning", "recipes-planning", "active-run", proof);
  if (!run || date < run.startOn || date > run.endOn) return;
  const count = (await queryHouseholdDatabase(context, "recipes", "SELECT count(*) AS count FROM recipes_meals WHERE scheduled_on BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR id<>$3)", [run.startOn,run.endOn,excludingId ?? null])).rows[0];
  if (Number(count.count) + 1 > 1000) throw new ValidationError("A procurement run can include at most 1000 meals.");
}
