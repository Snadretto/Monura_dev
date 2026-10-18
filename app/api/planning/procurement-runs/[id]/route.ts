import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { updateProcurementRun } = await loadPlanningBackend();
      const run = await updateProcurementRun(household, (await context.params).id, await readJsonBody(request));
      return run ? privateJson({ run }) : privateJson({ error: "Procurement run not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
