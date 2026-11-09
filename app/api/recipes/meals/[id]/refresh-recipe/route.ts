import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { refreshPlannedMeal } = await loadRecipesBackend();
      const meal = await refreshPlannedMeal(household, (await context.params).id, await readJsonBody(request));
      return meal ? privateJson({ meal }) : privateJson({ error: "Meal not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
