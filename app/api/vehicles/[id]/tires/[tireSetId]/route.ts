import { NextResponse, type NextRequest } from "next/server";
import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; tireSetId: string }> };
export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { updateVehicleTireSet } = await loadVehiclesBackend();
    const { id, tireSetId } = await context.params;
    const tires = await updateVehicleTireSet(parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"), await readJsonBody(request));
    return tires ? NextResponse.json({ tires }) : NextResponse.json({ error: "Tire set not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
export { PATCH as PUT };
export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { deleteVehicleTireSet } = await loadVehiclesBackend();
    const { id, tireSetId } = await context.params;
    const deleted = await deleteVehicleTireSet(parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Tire set not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
