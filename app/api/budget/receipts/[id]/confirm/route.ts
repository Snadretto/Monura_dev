import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { confirmBudgetReceipt } from "@/lib/server/budget-service";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const transaction = await confirmBudgetReceipt(parsePositiveInteger(id, "Receipt id"), await readJsonBody(request));
    return transaction ? NextResponse.json({ transaction }) : NextResponse.json({ error: "Receipt not found or already confirmed." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
