import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { deleteBudgetAccount, updateBudgetAccount } from "@/lib/server/budget-service";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const account = await updateBudgetAccount(parsePositiveInteger(id, "Account id"), await readJsonBody(request));
    return account ? NextResponse.json({ account }) : NextResponse.json({ error: "Budget account not found." }, { status: 404 });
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
    const deleted = await deleteBudgetAccount(parsePositiveInteger(id, "Account id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Budget account not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
