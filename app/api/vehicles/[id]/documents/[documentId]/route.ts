import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; documentId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleDocument } = await loadVehiclesBackend();
      const { id, documentId } = await context.params;
      const documents = await updateVehicleDocument(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(documentId, "Document id"),
        await readJsonBody(request)
      );
      return documents
        ? privateJson({ documents })
        : privateJson({ error: "Vehicle document not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleDocument } = await loadVehiclesBackend();
      const { id, documentId } = await context.params;
      const deleted = await deleteVehicleDocument(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(documentId, "Document id")
      );
      return deleted
        ? privateJson({ deleted: true })
        : privateJson({ error: "Vehicle document not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
