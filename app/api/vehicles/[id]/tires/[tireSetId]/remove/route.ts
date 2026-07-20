import { NextResponse, type NextRequest } from "next/server";
import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; tireSetId: string }> };
export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;
    const { removeVehicleTireSet } = await loadVehiclesBackend();
    const { id, tireSetId } = await context.params;
    const tires = await removeVehicleTireSet(parsePositiveInteger(id, "Vehicle id"), parsePositiveInteger(tireSetId, "Tire set id"), await readJsonBody(request));
    return tires ? NextResponse.json({ tires }) : NextResponse.json({ error: "No active tire mounting found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
