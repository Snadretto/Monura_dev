import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { fetchBudgetCategories } = await loadBudgetBackend();
    return NextResponse.json({ categories: await fetchBudgetCategories() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { createBudgetCategory } = await loadBudgetBackend();
    return NextResponse.json({ category: await createBudgetCategory(await readJsonBody(request)) }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
