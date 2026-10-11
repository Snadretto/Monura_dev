import type { NextResponse, NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; draftId: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "vehicles", async household => {
      const { confirmVehicleOcrDraft } = await loadVehiclesBackend();
      const { id, draftId } = await context.params;
      const ocr = await confirmVehicleOcrDraft(household,
        parsePositiveInteger(id, "Vehicle id"),
        parsePositiveInteger(draftId, "OCR draft id")
      );
      return ocr
        ? privateJson({ ocr })
        : privateJson({ error: "Unconfirmed OCR draft not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
