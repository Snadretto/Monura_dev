import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; tireSetId: string }> };
export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { removeVehicleTireSet } = await loadVehiclesBackend();
      const { id, tireSetId } = await context.params;
      const tires = await removeVehicleTireSet(household, parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"), await readJsonBody(request));
      return tires ? privateJson({ tires }) : privateJson({ error: "No active tire mounting found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
