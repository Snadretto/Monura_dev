import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { addRecommendedBudgetCategories } = await loadBudgetBackend();
    return NextResponse.json(await addRecommendedBudgetCategories(), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
