import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { getBudgetPeriod, updateBudgetPeriod } from "@/lib/server/budget-service";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    return NextResponse.json({
      period: await getBudgetPeriod(request.nextUrl.searchParams.get("month"))
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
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
