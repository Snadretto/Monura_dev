import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import type { BudgetTransactionStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { fetchBudgetTransactions } = await loadBudgetBackend();
      return privateJson({ transactions: await fetchBudgetTransactions(household, { month: request.nextUrl.searchParams.get("month"), status: (request.nextUrl.searchParams.get("status") || undefined) as BudgetTransactionStatus | undefined }) });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { createBudgetTransaction } = await loadBudgetBackend();
      return privateJson({ transaction: await createBudgetTransaction(household, await readJsonBody(request)) }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
