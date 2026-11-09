import { withRecipesMealMutation } from "@/lib/server/integrations/recipes-meals";
import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { getPlannedMeal } = await loadRecipesBackend();
      const meal = await getPlannedMeal(household, (await context.params).id);
      return meal ? privateJson({ meal }) : privateJson({ error: "Meal not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withRecipesMealMutation(request, async (household, activeRun) => {
      const { updatePlannedMeal } = await loadRecipesBackend();
      const meal = await updatePlannedMeal(household, (await context.params).id, await readJsonBody(request), activeRun);
      return meal ? privateJson({ meal }) : privateJson({ error: "Meal not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { deletePlannedMeal } = await loadRecipesBackend();
      const deleted = await deletePlannedMeal(household, (await context.params).id, await readJsonBody(request));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Meal not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
