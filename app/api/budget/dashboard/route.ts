import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";
import type { BudgetScenario } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { getBudgetDashboard } = await loadBudgetBackend();
    const month = request.nextUrl.searchParams.get("month");
    const scenario = (request.nextUrl.searchParams.get("scenario") || "current") as BudgetScenario;
    return NextResponse.json(await getBudgetDashboard(month, scenario));
  } catch (error) {
    return handleRouteError(error);
  }
}
