import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; eventId: string }> };
export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleEvent } = await loadVehiclesBackend(); const { id,eventId } = await context.params;
      const events = await updateVehicleEvent(household, parsePositiveInteger(id,"Vehicle id"),parsePositiveInteger(eventId,"Event id"),await readJsonBody(request));
      return events ? privateJson({ events }) : privateJson({ error: "Vehicle event not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
export { PATCH as PUT };
export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleEvent } = await loadVehiclesBackend(); const { id,eventId } = await context.params;
      const deleted = await deleteVehicleEvent(household, parsePositiveInteger(id,"Vehicle id"),parsePositiveInteger(eventId,"Event id"));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Vehicle event not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
