import type { NextResponse, NextRequest } from "next/server";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleTechnicalProfile } = await loadVehiclesBackend(); const { id } = await context.params;
      const technical = await getVehicleTechnicalProfile(household, parsePositiveInteger(id, "Vehicle id"));
      return technical ? privateJson({ technical }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}

export async function PUT(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { updateVehicleTechnicalProfile } = await loadVehiclesBackend(); const { id } = await context.params;
      const technical = await updateVehicleTechnicalProfile(household, parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
      return technical ? privateJson({ technical }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
