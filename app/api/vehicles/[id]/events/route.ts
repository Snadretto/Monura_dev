import type { NextResponse, NextRequest } from "next/server";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleEvents } = await loadVehiclesBackend(); const { id } = await context.params;
      const events = await getVehicleEvents(household, parsePositiveInteger(id, "Vehicle id"));
      return events ? privateJson({ events }) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleEvent } = await loadVehiclesBackend(); const { id } = await context.params;
      const events = await createVehicleEvent(household, parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
      return events ? privateJson({ events }, 201) : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) { return handleRouteError(error); }
}
