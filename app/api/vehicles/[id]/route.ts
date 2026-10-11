import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicle } = await loadVehiclesBackend();
      const { id } = await context.params;
      const vehicle = await getVehicle(household, parsePositiveInteger(id, "Vehicle id"));
      if (!vehicle) return privateJson({ error: "Vehicle not found." }, 404);
      return privateJson({ vehicle });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicle } = await loadVehiclesBackend();
      const { id } = await context.params;
      const vehicle = await updateVehicle(household,
        parsePositiveInteger(id, "Vehicle id"),
        await readJsonBody(request)
      );
      if (!vehicle) return privateJson({ error: "Vehicle not found." }, 404);
      return privateJson({ vehicle });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicle } = await loadVehiclesBackend();
      const { id } = await context.params;
      const deleted = await deleteVehicle(household, parsePositiveInteger(id, "Vehicle id"));
      if (!deleted) return privateJson({ error: "Vehicle not found." }, 404);
      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
