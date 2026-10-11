import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPlanningBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { updateShoppingListItem } = await loadPlanningBackend();
      const { id } = await context.params;
      const item = await updateShoppingListItem(household, parsePositiveInteger(id, "Shopping item id"),
        await readJsonBody(request)
      );
      if (!item) {
        return privateJson({ error: "Shopping item not found." }, 404);
      }

      return privateJson({ item });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { deleteShoppingListItem } = await loadPlanningBackend();
      const { id } = await context.params;
      const deleted = await deleteShoppingListItem(household, parsePositiveInteger(id, "Shopping item id"));
      if (!deleted) {
        return privateJson({ error: "Shopping item not found." }, 404);
      }

      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
