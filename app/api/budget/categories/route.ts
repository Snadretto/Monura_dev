import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { createBudgetCategory, fetchBudgetCategories } from "@/lib/server/budget-service";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    return NextResponse.json({ categories: await fetchBudgetCategories() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    return NextResponse.json({ category: await createBudgetCategory(await readJsonBody(request)) }, { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
