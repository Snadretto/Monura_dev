import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { getBudgetDashboard } from "@/lib/server/budget-service";
import { handleRouteError } from "@/lib/server/http";
import type { BudgetScenario } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    const month = request.nextUrl.searchParams.get("month");
    const scenario = (request.nextUrl.searchParams.get("scenario") || "current") as BudgetScenario;
    return NextResponse.json(await getBudgetDashboard(month, scenario));
  } catch (error) {
    return handleRouteError(error);
  }
}
