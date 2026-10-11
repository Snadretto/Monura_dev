import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleMileageAnalysis } = await loadVehiclesBackend();
      const { id } = await context.params;
      const analysis = await getVehicleMileageAnalysis(household,
        parsePositiveInteger(id, "Vehicle id"),
        request.nextUrl.searchParams.get("from"),
        request.nextUrl.searchParams.get("to")
      );
      return analysis
        ? privateJson({ analysis })
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
