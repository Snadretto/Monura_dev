import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { getRecipe } = await loadPlanningBackend();
      const recipe = await getRecipe(household, (await context.params).id);
      return recipe ? privateJson({ recipe }) : privateJson({ error: "Recipe not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { updateRecipe } = await loadPlanningBackend();
      const recipe = await updateRecipe(household, (await context.params).id, await readJsonBody(request));
      return recipe ? privateJson({ recipe }) : privateJson({ error: "Recipe not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
