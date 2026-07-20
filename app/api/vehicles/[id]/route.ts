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

    const { getVehicle } = await loadVehiclesBackend();
    const { id } = await context.params;
    const vehicle = await getVehicle(parsePositiveInteger(id, "Vehicle id"));
    if (!vehicle) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ vehicle });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;

    const { updateVehicle } = await loadVehiclesBackend();
    const { id } = await context.params;
    const vehicle = await updateVehicle(
      parsePositiveInteger(id, "Vehicle id"),
      await readJsonBody(request)
    );
    if (!vehicle) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ vehicle });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;

    const { deleteVehicle } = await loadVehiclesBackend();
    const { id } = await context.params;
    const deleted = await deleteVehicle(parsePositiveInteger(id, "Vehicle id"));
    if (!deleted) return NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
