import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { deleteBudgetCategory, updateBudgetCategory } from "@/lib/server/budget-service";
import { handleRouteError, parsePositiveInteger, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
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
    const deleted = await deleteBudgetCategory(parsePositiveInteger(id, "Category id"));
    return deleted ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "Category not found." }, { status: 404 });
  } catch (error) {
    return handleRouteError(error);
  }
}
