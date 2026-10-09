import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { fetchVehicles } = await loadVehiclesBackend();
      return privateJson({ vehicles: await fetchVehicles(household) });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicle } = await loadVehiclesBackend();
      const vehicle = await createVehicle(household, await readJsonBody(request));
      return privateJson({ vehicle }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
