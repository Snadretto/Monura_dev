import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { getBudgetPeriod, getCurrentBudgetPeriod } = await loadBudgetBackend();
    const month = request.nextUrl.searchParams.get("month");
    return NextResponse.json({
      period: month
        ? await getBudgetPeriod(month)
        : await getCurrentBudgetPeriod(request.nextUrl.searchParams.get("date"))
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    const { updateBudgetPeriod } = await loadBudgetBackend();
    return NextResponse.json({
      period: await updateBudgetPeriod(
        request.nextUrl.searchParams.get("month"),
        await readJsonBody(request)
      )
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export { PATCH as PUT };
