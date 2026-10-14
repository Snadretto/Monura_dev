import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchPlanningIngredients } = await loadPlanningBackend();
      return privateJson({ ingredients: await fetchPlanningIngredients(household, request.nextUrl.searchParams.get("search") ?? "") });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createPlanningIngredient } = await loadPlanningBackend();
      return privateJson({ ingredient: await createPlanningIngredient(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) { return handleRouteError(error); }
}
