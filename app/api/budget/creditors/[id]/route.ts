import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { updateBudgetCreditor } = await loadBudgetBackend();
    const { id } = await context.params;
    const creditor = await updateBudgetCreditor(parsePositiveInteger(id, "Creditor id"), await readJsonBody(request));
    return creditor ? NextResponse.json({ creditor }) : NextResponse.json({ error: "Creditor not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
