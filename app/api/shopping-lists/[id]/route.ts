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
      const { updateShoppingList } = await loadPlanningBackend();
      const { id } = await context.params;
      const list = await updateShoppingList(household, parsePositiveInteger(id, "Shopping list id"),
        await readJsonBody(request)
      );
      if (!list) {
        return privateJson({ error: "Shopping list not found." }, 404);
      }

      return privateJson({ list });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "planning", async household => {
      const { deleteShoppingList } = await loadPlanningBackend();
      const { id } = await context.params;
      const deleted = await deleteShoppingList(household, parsePositiveInteger(id, "Shopping list id"));
      if (!deleted) {
        return privateJson({ error: "Shopping list not found." }, 404);
      }

      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
