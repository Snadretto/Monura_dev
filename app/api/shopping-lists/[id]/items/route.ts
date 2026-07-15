import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "planning");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { createShoppingListItem } = await loadPlanningBackend();
    const { id } = await context.params;
    const item = await createShoppingListItem(
      parsePositiveInteger(id, "Shopping list id"),
      await readJsonBody(request)
    );
    if (!item) {
      return NextResponse.json({ error: "Shopping list not found." }, { status: 404 });
    }

    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
