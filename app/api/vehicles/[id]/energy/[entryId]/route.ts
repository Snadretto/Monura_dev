import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; entryId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleEnergyEntry } = await loadVehiclesBackend();
      const { id, entryId } = await context.params;
      const energy = await updateVehicleEnergyEntry(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(entryId, "Energy entry id"),
        await readJsonBody(request)
      );
      if (!energy) return privateJson({ error: "Energy entry not found." }, 404);
      return privateJson({ energy });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleEnergyEntry } = await loadVehiclesBackend();
      const { id, entryId } = await context.params;
      const deleted = await deleteVehicleEnergyEntry(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(entryId, "Energy entry id")
      );
      if (!deleted) return privateJson({ error: "Energy entry not found." }, 404);
      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
