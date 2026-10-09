import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleMileage } = await loadVehiclesBackend();
      const { id } = await context.params;
      const mileage = await getVehicleMileage(household, parsePositiveInteger(id, "Vehicle id"));
      if (!mileage) return privateJson({ error: "Vehicle not found." }, 404);
      return privateJson({ mileage });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleMileageEntry } = await loadVehiclesBackend();
      const { id } = await context.params;
      const mileage = await createVehicleMileageEntry(household,
        parsePositiveInteger(id, "Vehicle id"),
        await readJsonBody(request)
      );
      if (!mileage) return privateJson({ error: "Vehicle not found." }, 404);
      return privateJson({ mileage }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
