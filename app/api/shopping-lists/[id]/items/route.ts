import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { createShoppingListItem } = await loadPlanningBackend();
      const { id } = await context.params;
      const item = await createShoppingListItem(household, parsePositiveInteger(id, "Shopping list id"),
        await readJsonBody(request)
      );
      if (!item) {
        return privateJson({ error: "Shopping list not found." }, 404);
      }

      return privateJson({ item }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
