import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { updateBudgetCreditor } = await loadBudgetBackend();
      const { id } = await context.params;
      const creditor = await updateBudgetCreditor(household, parsePositiveInteger(id, "Creditor id"), await readJsonBody(request));
      return creditor ? privateJson({ creditor }) : privateJson({ error: "Creditor not found." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
