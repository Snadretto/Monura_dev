import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { updateStandardItem } = await loadPantryBackend();
      const { id } = await context.params;
      const item = await updateStandardItem(household, parsePositiveInteger(id, "Standardized item id"),
        await readJsonBody(request)
      );
      if (!item) {
        return privateJson({ error: "Standardized item not found." }, 404);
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
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { deleteStandardItem } = await loadPantryBackend();
      const { id } = await context.params;
      const deleted = await deleteStandardItem(household, parsePositiveInteger(id, "Standardized item id"));
      if (!deleted) {
        return privateJson({ error: "Standardized item not found." }, 404);
      }
      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
