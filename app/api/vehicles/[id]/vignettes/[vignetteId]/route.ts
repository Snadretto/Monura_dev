import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; vignetteId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleVignette } = await loadVehiclesBackend();
      const { id, vignetteId } = await context.params;
      const documents = await updateVehicleVignette(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(vignetteId, "Vignette id"),
        await readJsonBody(request)
      );
      return documents
        ? privateJson({ documents })
        : privateJson({ error: "Vehicle vignette not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleVignette } = await loadVehiclesBackend();
      const { id, vignetteId } = await context.params;
      const deleted = await deleteVehicleVignette(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(vignetteId, "Vignette id")
      );
      return deleted
        ? privateJson({ deleted: true })
        : privateJson({ error: "Vehicle vignette not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
