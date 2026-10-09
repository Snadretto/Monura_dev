import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicle, getVehicleLease } = await loadVehiclesBackend();
      const { id } = await context.params;
      const vehicleId = parsePositiveInteger(id, "Vehicle id");
      const vehicle = await getVehicle(household, vehicleId);
      if (!vehicle) return privateJson({ error: "Vehicle not found." }, 404);
      const lease = await getVehicleLease(household, vehicleId, request.nextUrl.searchParams.get("as_of") || undefined);
      return privateJson({ lease });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { upsertVehicleLease } = await loadVehiclesBackend();
      const { id } = await context.params;
      const lease = await upsertVehicleLease(household, parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
      return lease ? privateJson({ lease }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { deleteVehicleLease } = await loadVehiclesBackend();
      const { id } = await context.params;
      const deleted = await deleteVehicleLease(household, parsePositiveInteger(id, "Vehicle id"));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Lease not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
