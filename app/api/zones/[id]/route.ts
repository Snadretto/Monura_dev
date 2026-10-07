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
      const { updateZone } = await loadPantryBackend();
      const { id } = await context.params;
      const zone = await updateZone(household, parsePositiveInteger(id, "Zone id"), await readJsonBody(request));
      if (!zone) {
        return privateJson({ error: "Zone not found." }, 404);
      }

      return privateJson({ zone });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { deleteZone } = await loadPantryBackend();
      const { id } = await context.params;
      const deleted = await deleteZone(household, parsePositiveInteger(id, "Zone id"));
      if (!deleted) {
        return privateJson({ error: "Zone not found." }, 404);
      }

      return privateJson({ deleted: true });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
