import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchRecipes } = await loadPlanningBackend();
      return privateJson({ recipes: await fetchRecipes(household, {
        search: request.nextUrl.searchParams.get("search") ?? "",
        archived: request.nextUrl.searchParams.get("archived") ?? "false"
      }) });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createRecipe } = await loadPlanningBackend();
      return privateJson({ recipe: await createRecipe(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) { return handleRouteError(error); }
}
