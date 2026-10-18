import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchProcurementRuns } = await loadPlanningBackend();
      const runs = await fetchProcurementRuns(household);
      return privateJson({ runs, activeRunId: runs.find(run => run.status === "active")?.id ?? null });
    });
  } catch (error) { return handleRouteError(error); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createProcurementRun } = await loadPlanningBackend();
      return privateJson({ run: await createProcurementRun(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) { return handleRouteError(error); }
}
