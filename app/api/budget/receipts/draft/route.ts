import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { createBudgetReceiptDraft } = await loadBudgetBackend();
      return privateJson({ receipt: await createBudgetReceiptDraft(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
