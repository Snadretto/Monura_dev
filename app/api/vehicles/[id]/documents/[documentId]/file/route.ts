import { NextResponse, type NextRequest } from "next/server";

import { handleRouteError, parsePositiveInteger } from "@/lib/server/http";
import { loadVehiclesBackend } from "@/lib/server/module-backend-loader";
import { requireModuleApiSession } from "@/lib/server/module-guard";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string; documentId: string }> };

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "vehicles");
    if ("response" in auth) return auth.response;
    const { getVehicleDocumentFile } = await loadVehiclesBackend();
    const { id, documentId } = await context.params;
    const result = await getVehicleDocumentFile(
      parsePositiveInteger(id, "Vehicle id"),
      parsePositiveInteger(documentId, "Document id")
    );
    if (!result) return NextResponse.json({ error: "Vehicle document not found." }, { status: 404 });
    const encodedName = encodeURIComponent(result.document.fileName).replace(
      /[!'()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    );
    return new NextResponse(new Uint8Array(result.bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="vehicle-document"; filename*=UTF-8''${encodedName}`,
        "Content-Length": String(result.document.sizeBytes),
        "Content-Type": result.document.mimeType,
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
