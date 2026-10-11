import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { fetchShoppingLists } = await loadPlanningBackend();
      return privateJson({ lists: await fetchShoppingLists(household) });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createShoppingList } = await loadPlanningBackend();
      const list = await createShoppingList(household, await readJsonBody(request));
      return privateJson({ list }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
