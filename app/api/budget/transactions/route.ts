import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import type { BudgetTransactionStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { fetchBudgetTransactions } = await loadBudgetBackend();
    return NextResponse.json({ transactions: await fetchBudgetTransactions({ month: request.nextUrl.searchParams.get("month"), status: (request.nextUrl.searchParams.get("status") || undefined) as BudgetTransactionStatus | undefined }) });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { createBudgetTransaction } = await loadBudgetBackend();
    return NextResponse.json({ transaction: await createBudgetTransaction(await readJsonBody(request)) }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
