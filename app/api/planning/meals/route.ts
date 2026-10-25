import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchPlannedMeals } = await loadPlanningBackend();
      return privateJson({ meals: await fetchPlannedMeals(household, request.nextUrl.searchParams.get("from"), request.nextUrl.searchParams.get("to")) });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createPlannedMeal } = await loadPlanningBackend();
      const meal = await createPlannedMeal(household, await readJsonBody(request));
      return meal ? privateJson({ meal }, 201) : privateJson({ error: "Recipe not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
