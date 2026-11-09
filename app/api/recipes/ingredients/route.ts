import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadRecipesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { fetchIngredients } = await loadRecipesBackend();
      return privateJson({ ingredients: await fetchIngredients(household, request.nextUrl.searchParams.get("search") ?? "") });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "recipes", async household => {
      const { createIngredient } = await loadRecipesBackend();
      return privateJson({ ingredient: await createIngredient(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) { return handleRouteError(error); }
}
