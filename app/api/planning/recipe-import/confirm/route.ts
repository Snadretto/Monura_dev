import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { saveImportedRecipe } = await loadPlanningBackend();
      return privateJson({ recipe: await saveImportedRecipe(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) { return handleRouteError(error); }
}
