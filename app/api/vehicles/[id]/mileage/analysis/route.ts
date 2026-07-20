import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicleMileageAnalysis } = await loadVehiclesBackend();
    const { id } = await context.params;
    const analysis = await getVehicleMileageAnalysis(
      parsePositiveInteger(id, "Vehicle id"),
      request.nextUrl.searchParams.get("from"),
      request.nextUrl.searchParams.get("to")
    );
    return analysis
      ? NextResponse.json({ analysis })
      : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
