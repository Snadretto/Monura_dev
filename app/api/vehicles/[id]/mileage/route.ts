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
    const { getVehicleMileage } = await loadVehiclesBackend();
    const { id } = await context.params;
    const mileage = await getVehicleMileage(parsePositiveInteger(id, "Vehicle id"));
    if (!mileage) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ mileage });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { createVehicleMileageEntry } = await loadVehiclesBackend();
    const { id } = await context.params;
    const mileage = await createVehicleMileageEntry(
      parsePositiveInteger(id, "Vehicle id"),
      await readJsonBody(request)
    );
    if (!mileage) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ mileage }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
