import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; entryId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleMileageEntry } = await loadVehiclesBackend();
      const { id, entryId } = await context.params;
      const mileage = await updateVehicleMileageEntry(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(entryId, "Mileage entry id"),
        await readJsonBody(request)
      );
      if (!mileage) return privateJson({ error: "Mileage entry not found." }, 404);
      return privateJson({ mileage });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleMileageEntry } = await loadVehiclesBackend();
      const { id, entryId } = await context.params;
      const deleted = await deleteVehicleMileageEntry(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(entryId, "Mileage entry id")
      );
      if (!deleted) return privateJson({ error: "Mileage entry not found." }, 404);
      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
