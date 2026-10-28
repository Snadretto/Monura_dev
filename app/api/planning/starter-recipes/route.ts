import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchStarterCatalog } = await loadPlanningBackend();
      return privateJson({ catalog: await fetchStarterCatalog(household) });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { importStarterRecipes } = await loadPlanningBackend();
      return privateJson({ result: await importStarterRecipes(household, await readJsonBody(request)) });
    });
  } catch (error) { return handleRouteError(error); }
}
