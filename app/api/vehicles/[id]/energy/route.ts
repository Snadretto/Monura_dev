import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { getVehicleEnergy } = await loadVehiclesBackend();
    const { id } = await context.params;
    const energy = await getVehicleEnergy(parsePositiveInteger(id, "Vehicle id"));
    if (!energy) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ energy });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { createVehicleEnergyEntry } = await loadVehiclesBackend();
    const { id } = await context.params;
    const energy = await createVehicleEnergyEntry(
      parsePositiveInteger(id, "Vehicle id"),
      await readJsonBody(request)
    );
    if (!energy) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ energy }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
