import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { confirmBudgetReceipt } = await loadBudgetBackend();
    const { id } = await context.params;
    const transaction = await confirmBudgetReceipt(parsePositiveInteger(id, "Receipt id"), await readJsonBody(request));
    return transaction ? NextResponse.json({ transaction }) : NextResponse.json({ error: "Receipt not found or already confirmed." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
