import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicleFleetSummary } = await loadVehiclesBackend();
    return NextResponse.json({ summary: await getVehicleFleetSummary() });
  } catch (error) {
    return handleRouteError(error);
  }
}
