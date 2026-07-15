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
    const { updateStandardItem } = await loadPantryBackend();
    const { id } = await context.params;
    const item = await updateStandardItem(
      parsePositiveInteger(id, "Standardized item id"),
      await readJsonBody(request)
    );
    if (!item) {
      return NextResponse.json({ error: "Standardized item not found." }, { status: 404 });
    }
    return NextResponse.json({ item });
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
    const { deleteStandardItem } = await loadPantryBackend();
    const { id } = await context.params;
    const deleted = await deleteStandardItem(parsePositiveInteger(id, "Standardized item id"));
    if (!deleted) {
      return NextResponse.json({ error: "Standardized item not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
