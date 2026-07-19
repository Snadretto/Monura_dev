import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; vignetteId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { updateVehicleVignette } = await loadVehiclesBackend();
    const { id, vignetteId } = await context.params;
    const documents = await updateVehicleVignette(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(vignetteId, "Vignette id"),
      await readJsonBody(request)
    );
    return documents
      ? NextResponse.json({ documents })
      : NextResponse.json({ error: "Vehicle vignette not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { deleteVehicleVignette } = await loadVehiclesBackend();
    const { id, vignetteId } = await context.params;
    const deleted = await deleteVehicleVignette(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(vignetteId, "Vignette id")
    );
    return deleted
      ? NextResponse.json({ deleted: true })
      : NextResponse.json({ error: "Vehicle vignette not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
