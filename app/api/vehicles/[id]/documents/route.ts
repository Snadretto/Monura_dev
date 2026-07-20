import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicleDocuments } = await loadVehiclesBackend();
    const { id } = await context.params;
    const documents = await getVehicleDocuments(parsePositiveInteger(id, "Vehicle id"));
    return documents
      ? NextResponse.json({ documents })
      : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { createVehicleDocument } = await loadVehiclesBackend();
    const { id } = await context.params;
    const form = await request.formData();
    const file = form.get("file");
    const documents = await createVehicleDocument(
      parsePositiveInteger(id, "Vehicle id"),
      {
        document_type: form.get("document_type"),
        title: form.get("title"),
        notes: form.get("notes")
      },
      file as File
    );
    return documents
      ? NextResponse.json({ documents }, { status: 201 })
      : NextResponse.json({ error: "Vehicle not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
