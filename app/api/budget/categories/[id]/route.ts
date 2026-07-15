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
    const { id } = await context.params;
    const { updateBudgetCategory } = await loadBudgetBackend();
    const category = await updateBudgetCategory(parsePositiveInteger(id, "Category id"), await readJsonBody(request));
    return category ? NextResponse.json({ category }) : NextResponse.json({ error: "Category not found." }, { status: 404 });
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
    const { deleteBudgetCategory } = await loadBudgetBackend();
    const deleted = await deleteBudgetCategory(parsePositiveInteger(id, "Category id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Category not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
