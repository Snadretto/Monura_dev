import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { previewRecipeUrlImport } = await loadPlanningBackend();
      return privateJson({ preview: await previewRecipeUrlImport(household, await readJsonBody(request), request.signal) });
    });
  } catch (error) { return handleRouteError(error); }
}
