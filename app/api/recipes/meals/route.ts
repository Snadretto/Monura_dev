import { withRecipesMealMutation } from "@/lib/server/integrations/recipes-meals";
import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { fetchPlannedMeals } = await loadRecipesBackend();
      return privateJson({ meals: await fetchPlannedMeals(household, request.nextUrl.searchParams.get("from"), request.nextUrl.searchParams.get("to")) });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withRecipesMealMutation(request, async (household, activeRun) => {
      const { createPlannedMeal } = await loadRecipesBackend();
      const meal = await createPlannedMeal(household, await readJsonBody(request), activeRun);
      return meal ? privateJson({ meal }, 201) : privateJson({ error: "Recipe not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
