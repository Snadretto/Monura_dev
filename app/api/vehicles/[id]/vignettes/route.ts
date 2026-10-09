import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleDocuments } = await loadVehiclesBackend();
      const { id } = await context.params;
      const documents = await getVehicleDocuments(household, parsePositiveInteger(id, "Vehicle id"));
      return documents
        ? privateJson({ documents })
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleVignette } = await loadVehiclesBackend();
      const { id } = await context.params;
      const documents = await createVehicleVignette(household,
        parsePositiveInteger(id, "Vehicle id"),
        await readJsonBody(request)
      );
      return documents
        ? privateJson({ documents }, 201)
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
