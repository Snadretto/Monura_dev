import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleCostSummary } = await loadVehiclesBackend(); const { id } = await context.params;
      const costs = await getVehicleCostSummary(household, parsePositiveInteger(id, "Vehicle id"));
      return costs ? privateJson({ costs }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
