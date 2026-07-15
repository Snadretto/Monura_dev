import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "planning");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { updateShoppingList } = await loadPlanningBackend();
    const { id } = await context.params;
    const list = await updateShoppingList(
      parsePositiveInteger(id, "Shopping list id"),
      await readJsonBody(request)
    );
    if (!list) {
      return NextResponse.json({ error: "Shopping list not found." }, { status: 404 });
    }

    return NextResponse.json({ list });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "planning");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { deleteShoppingList } = await loadPlanningBackend();
    const { id } = await context.params;
    const deleted = await deleteShoppingList(parsePositiveInteger(id, "Shopping list id"));
    if (!deleted) {
      return NextResponse.json({ error: "Shopping list not found." }, { status: 404 });
    }

    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
