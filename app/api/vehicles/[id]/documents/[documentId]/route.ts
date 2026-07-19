import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; documentId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { updateVehicleDocument } = await loadVehiclesBackend();
    const { id, documentId } = await context.params;
    const documents = await updateVehicleDocument(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(documentId, "Document id"),
      await readJsonBody(request)
    );
    return documents
      ? NextResponse.json({ documents })
      : NextResponse.json({ error: "Vehicle document not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { deleteVehicleDocument } = await loadVehiclesBackend();
    const { id, documentId } = await context.params;
    const deleted = await deleteVehicleDocument(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(documentId, "Document id")
    );
    return deleted
      ? NextResponse.json({ deleted: true })
      : NextResponse.json({ error: "Vehicle document not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
