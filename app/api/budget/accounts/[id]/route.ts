import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { id } = await context.params;
      const { updateBudgetAccount } = await loadBudgetBackend();
      const account = await updateBudgetAccount(household, parsePositiveInteger(id, "Account id"), await readJsonBody(request));
      return account ? privateJson({ account }) : privateJson({ error: "Budget account not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { id } = await context.params;
      const { deleteBudgetAccount } = await loadBudgetBackend();
      const deleted = await deleteBudgetAccount(household, parsePositiveInteger(id, "Account id"));
      return deleted ? privateJson({ deleted: true }) : privateJson({ error: "Budget account not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
