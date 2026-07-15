import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { createBudgetAccount, fetchBudgetAccounts } from "@/lib/server/budget-service";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    return NextResponse.json({ accounts: await fetchBudgetAccounts() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireModuleApiSession(request, "budget");
    if ("response" in auth) return auth.response;
    return NextResponse.json({ account: await createBudgetAccount(await readJsonBody(request)) }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
