import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { getPlanningIngredient } = await loadPlanningBackend();
      const ingredient = await getPlanningIngredient(household, (await context.params).id);
      return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { updatePlanningIngredient } = await loadPlanningBackend();
      const ingredient = await updatePlanningIngredient(household, (await context.params).id, await readJsonBody(request));
      return ingredient ? privateJson({ ingredient }) : privateJson({ error: "Ingredient not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { deletePlanningIngredient } = await loadPlanningBackend();
      const deleted = await deletePlanningIngredient(household, (await context.params).id, await readJsonBody(request));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Ingredient not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
