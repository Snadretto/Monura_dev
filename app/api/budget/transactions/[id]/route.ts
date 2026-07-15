import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { deleteBudgetTransaction, updateBudgetTransaction } from "@/lib/server/budget-service";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const transaction = await updateBudgetTransaction(parsePositiveInteger(id, "Transaction id"), await readJsonBody(request));
    return transaction ? NextResponse.json({ transaction }) : NextResponse.json({ error: "Transaction not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const deleted = await deleteBudgetTransaction(parsePositiveInteger(id, "Transaction id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Transaction not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
