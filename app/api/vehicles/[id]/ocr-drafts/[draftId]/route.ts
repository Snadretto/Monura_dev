import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; draftId: string }> };

export async function PUT(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { updateVehicleOcrDraft } = await loadVehiclesBackend();
    const { id, draftId } = await context.params;
    const ocr = await updateVehicleOcrDraft(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(draftId, "OCR draft id"),
      await readJsonBody(request)
    );
    return ocr
      ? NextResponse.json({ ocr })
      : NextResponse.json({ error: "Unconfirmed OCR draft not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PUT as PATCH };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { deleteVehicleOcrDraft } = await loadVehiclesBackend();
    const { id, draftId } = await context.params;
    const deleted = await deleteVehicleOcrDraft(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(draftId, "OCR draft id")
    );
    return deleted
      ? NextResponse.json({ deleted: true })
      : NextResponse.json({ error: "Unconfirmed OCR draft not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
