import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { getBudgetYearOverview, updateBudgetOverviewStartMonth } from "@/lib/server/budget-service";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import type { BudgetScenario } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    const year = request.nextUrl.searchParams.get("year");
    const startMonth = request.nextUrl.searchParams.get("startMonth");
    const scenario = (request.nextUrl.searchParams.get("scenario") || "current") as BudgetScenario;
    return NextResponse.json(await getBudgetYearOverview(year, scenario, startMonth));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    return NextResponse.json({
      startMonth: await updateBudgetOverviewStartMonth(await readJsonBody(request))
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
