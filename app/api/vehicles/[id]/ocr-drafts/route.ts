import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { getVehicleOcrDrafts } = await loadVehiclesBackend();
      const { id } = await context.params;
      const ocr = await getVehicleOcrDrafts(household, parsePositiveInteger(id, "Vehicle id"));
      return ocr
        ? privateJson({ ocr })
        : privateJson({ error: "Vehicle not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { createVehicleOcrDraft } = await loadVehiclesBackend();
      const { id } = await context.params;
      const ocr = await createVehicleOcrDraft(household,
        parsePositiveInteger(id, "Vehicle id"),
        await readJsonBody(request)
      );
      return ocr
        ? privateJson({ ocr }, 201)
        : privateJson({ error: "Vehicle or document not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
