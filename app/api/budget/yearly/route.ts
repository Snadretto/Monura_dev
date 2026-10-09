import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import type { BudgetScenario } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { getBudgetYearOverview } = await loadBudgetBackend();
      const year = request.nextUrl.searchParams.get("year");
      const startMonth = request.nextUrl.searchParams.get("startMonth");
      const scenario = (request.nextUrl.searchParams.get("scenario") || "current") as BudgetScenario;
      return privateJson(await getBudgetYearOverview(household, year, scenario, startMonth));
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { updateBudgetOverviewStartMonth } = await loadBudgetBackend();
      return privateJson({
        startMonth: await updateBudgetOverviewStartMonth(household, await readJsonBody(request))
      });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
