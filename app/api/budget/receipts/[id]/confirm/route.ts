import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { confirmBudgetReceipt } = await loadBudgetBackend();
      const { id } = await context.params;
      const transaction = await confirmBudgetReceipt(household, parsePositiveInteger(id, "Receipt id"), await readJsonBody(request));
      return transaction ? privateJson({ transaction }) : privateJson({ error: "Receipt not found or already confirmed." }, 404);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
