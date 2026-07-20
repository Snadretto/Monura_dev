import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicle, getVehicleLease } = await loadVehiclesBackend();
    const { id } = await context.params;
    const vehicleId = parsePositiveInteger(id, "Vehicle id");
    const vehicle = await getVehicle(vehicleId);
    if (!vehicle) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    const lease = await getVehicleLease(vehicleId, request.nextUrl.searchParams.get("as_of") || undefined);
    return NextResponse.json({ lease });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { upsertVehicleLease } = await loadVehiclesBackend();
    const { id } = await context.params;
    const lease = await upsertVehicleLease(parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
    return lease ? NextResponse.json({ lease }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { deleteVehicleLease } = await loadVehiclesBackend();
    const { id } = await context.params;
    const deleted = await deleteVehicleLease(parsePositiveInteger(id, "Vehicle id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Lease not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
