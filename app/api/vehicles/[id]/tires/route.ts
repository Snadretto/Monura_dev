import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleTires } = await loadVehiclesBackend();
      const { id } = await context.params;
      const tires = await getVehicleTires(household, parsePositiveInteger(id, "Vehicle id"));
      return tires ? privateJson({ tires }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleTireSet } = await loadVehiclesBackend();
      const { id } = await context.params;
      const tires = await createVehicleTireSet(household, parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
      return tires ? privateJson({ tires }, 201) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
