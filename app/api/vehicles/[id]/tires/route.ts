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
    const { getVehicleTires } = await loadVehiclesBackend();
    const { id } = await context.params;
    const tires = await getVehicleTires(parsePositiveInteger(id, "Vehicle id"));
    return tires ? NextResponse.json({ tires }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { createVehicleTireSet } = await loadVehiclesBackend();
    const { id } = await context.params;
    const tires = await createVehicleTireSet(parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
    return tires ? NextResponse.json({ tires }, { status: 201 }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
