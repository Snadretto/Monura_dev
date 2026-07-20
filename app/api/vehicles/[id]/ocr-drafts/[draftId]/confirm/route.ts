import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; draftId: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { confirmVehicleOcrDraft } = await loadVehiclesBackend();
    const { id, draftId } = await context.params;
    const ocr = await confirmVehicleOcrDraft(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(draftId, "OCR draft id")
    );
    return ocr
      ? NextResponse.json({ ocr })
      : NextResponse.json({ error: "Unconfirmed OCR draft not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
