import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; entryId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { updateVehicleMileageEntry } = await loadVehiclesBackend();
    const { id, entryId } = await context.params;
    const mileage = await updateVehicleMileageEntry(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(entryId, "Mileage entry id"),
      await readJsonBody(request)
    );
    if (!mileage) return NextResponse.json({ error: "Mileage entry not found." }, { status: 404 });
    return NextResponse.json({ mileage });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { deleteVehicleMileageEntry } = await loadVehiclesBackend();
    const { id, entryId } = await context.params;
    const deleted = await deleteVehicleMileageEntry(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(entryId, "Mileage entry id")
    );
    if (!deleted) return NextResponse.json({ error: "Mileage entry not found." }, { status: 404 });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
