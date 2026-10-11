import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; tireSetId: string }> };
export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleTireSet } = await loadVehiclesBackend();
      const { id, tireSetId } = await context.params;
      const tires = await updateVehicleTireSet(household, parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"), await readJsonBody(request));
      return tires ? privateJson({ tires }) : privateJson({ error: "Tire set not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
export { PATCH as PUT };
export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleTireSet } = await loadVehiclesBackend();
      const { id, tireSetId } = await context.params;
      const deleted = await deleteVehicleTireSet(household, parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Tire set not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
