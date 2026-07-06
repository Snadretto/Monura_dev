import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { addRecommendedBudgetCategories } from "@/lib/server/budget-service";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    return NextResponse.json(await addRecommendedBudgetCategories(), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
