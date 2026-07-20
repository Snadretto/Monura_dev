import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicleOcrDrafts } = await loadVehiclesBackend();
    const { id } = await context.params;
    const ocr = await getVehicleOcrDrafts(parsePositiveInteger(id, "Vehicle id"));
    return ocr
      ? NextResponse.json({ ocr })
      : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { createVehicleOcrDraft } = await loadVehiclesBackend();
    const { id } = await context.params;
    const ocr = await createVehicleOcrDraft(
      parsePositiveInteger(id, "Vehicle id"),
      await readJsonBody(request)
    );
    return ocr
      ? NextResponse.json({ ocr }, { status: 201 })
      : NextResponse.json({ error: "Vehicle or document not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
