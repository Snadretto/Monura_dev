import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;

    const { fetchVehicles } = await loadVehiclesBackend();
    return NextResponse.json({ vehicles: await fetchVehicles() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "vehicles");
    if ("response" in authResult) return authResult.response;

    const { createVehicle } = await loadVehiclesBackend();
    const vehicle = await createVehicle(await readJsonBody(request));
    return NextResponse.json({ vehicle }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
