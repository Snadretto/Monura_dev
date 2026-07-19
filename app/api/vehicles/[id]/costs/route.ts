import { NextResponse, type NextRequest } from "next/server";
import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles"); if ("response" in auth) return auth.response;
    const { getVehicleCostSummary } = await loadVehiclesBackend(); const { id } = await context.params;
    const costs = await getVehicleCostSummary(parsePositiveInteger(id, "Vehicle id"));
    return costs ? NextResponse.json({ costs }) : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) { return handleRouteError(error); }
}
