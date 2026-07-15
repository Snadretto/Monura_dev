import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "planning");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { fetchShoppingLists } = await loadPlanningBackend();
    return NextResponse.json({ lists: await fetchShoppingLists() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "planning");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { createShoppingList } = await loadPlanningBackend();
    const list = await createShoppingList(await readJsonBody(request));
    return NextResponse.json({ list }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
