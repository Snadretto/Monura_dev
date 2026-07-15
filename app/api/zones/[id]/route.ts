import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { updateZone } = await loadPantryBackend();
    const { id } = await context.params;
    const zone = await updateZone(parsePositiveInteger(id, "Zone id"), await readJsonBody(request));
    if (!zone) {
      return NextResponse.json({ error: "Zone not found." }, { status: 404 });
    }

    return NextResponse.json({ zone });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { deleteZone } = await loadPantryBackend();
    const { id } = await context.params;
    const deleted = await deleteZone(parsePositiveInteger(id, "Zone id"));
    if (!deleted) {
      return NextResponse.json({ error: "Zone not found." }, { status: 404 });
    }

    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
