import { NextResponse, type NextRequest } from "next/server";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { getVehicleTechnicalProfile } = await loadVehiclesBackend(); const { id } = await context.params;
    const technical = await getVehicleTechnicalProfile(parsePositiveInteger(id, "Vehicle id"));
    return technical ? NextResponse.json({ technical }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}

export async function PUT(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { updateVehicleTechnicalProfile } = await loadVehiclesBackend(); const { id } = await context.params;
    const technical = await updateVehicleTechnicalProfile(parsePositiveInteger(id, "Vehicle id"), await readJsonBody(request));
    return technical ? NextResponse.json({ technical }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
