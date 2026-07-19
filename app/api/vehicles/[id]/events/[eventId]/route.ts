import { NextResponse, type NextRequest } from "next/server";
import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; eventId: string }> };
export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { updateVehicleEvent } = await loadVehiclesBackend(); const { id,eventId } = await context.params;
    const events = await updateVehicleEvent(parsePositiveInteger(id,"Vehicle id"),parsePositiveInteger(eventId,"Event id"),await readJsonBody(request));
    return events ? NextResponse.json({ events }) : NextResponse.json({ error: "Vehicle event not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
export { PATCH as PUT };
export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { deleteVehicleEvent } = await loadVehiclesBackend(); const { id,eventId } = await context.params;
    const deleted = await deleteVehicleEvent(parsePositiveInteger(id,"Vehicle id"),parsePositiveInteger(eventId,"Event id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Vehicle event not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
