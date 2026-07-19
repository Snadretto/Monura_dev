import { NextResponse, type NextRequest } from "next/server";
import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { getVehicleEvents } = await loadVehiclesBackend(); const { id } = await context.params;
    const events = await getVehicleEvents(parsePositiveInteger(id, "Vehicle id"));
    return events ? NextResponse.json({ events }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { createVehicleEvent } = await loadVehiclesBackend(); const { id } = await context.params;
    const events = await createVehicleEvent(parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
    return events ? NextResponse.json({ events }, { status: 201 }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
