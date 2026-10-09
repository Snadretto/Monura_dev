import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { getBudgetPeriod, getCurrentBudgetPeriod } = await loadBudgetBackend();
      const month = request.nextUrl.searchParams.get("month");
      return privateJson({
        period: month
          ? await getBudgetPeriod(household, month)
          : await getCurrentBudgetPeriod(household, request.nextUrl.searchParams.get("date"))
      });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { updateBudgetPeriod } = await loadBudgetBackend();
      return privateJson({
        period: await updateBudgetPeriod(household,
          request.nextUrl.searchParams.get("month"),
          await readJsonBody(request)
        )
      });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
