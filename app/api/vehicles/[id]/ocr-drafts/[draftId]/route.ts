import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; draftId: string }> };

export async function PUT(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleOcrDraft } = await loadVehiclesBackend();
      const { id, draftId } = await context.params;
      const ocr = await updateVehicleOcrDraft(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(draftId, "OCR draft id"),
        await readJsonBody(request)
      );
      return ocr
        ? privateJson({ ocr })
        : privateJson({ error: "Unconfirmed OCR draft not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PUT as PATCH };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleOcrDraft } = await loadVehiclesBackend();
      const { id, draftId } = await context.params;
      const deleted = await deleteVehicleOcrDraft(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(draftId, "OCR draft id")
      );
      return deleted
        ? privateJson({ deleted: true })
        : privateJson({ error: "Unconfirmed OCR draft not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
