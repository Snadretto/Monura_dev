import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleFleetSummary } = await loadVehiclesBackend();
      return privateJson({ summary: await getVehicleFleetSummary(household) });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
