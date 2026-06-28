import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { recordBudgetCreditorPayment } from "@/lib/server/budget-service";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const creditor = await recordBudgetCreditorPayment(parsePositiveInteger(id, "Creditor id"), await readJsonBody(request));
    return creditor ? NextResponse.json({ creditor }) : NextResponse.json({ error: "Creditor not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
