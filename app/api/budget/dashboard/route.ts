import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";
import type { BudgetScenario } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { getBudgetDashboard } = await loadBudgetBackend();
      const month = request.nextUrl.searchParams.get("month");
      const scenario = (request.nextUrl.searchParams.get("scenario") || "current") as BudgetScenario;
      return privateJson(await getBudgetDashboard(household, month, scenario));
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
