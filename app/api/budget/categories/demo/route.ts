import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { loadBudgetBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "budget", async household => {
      const { addRecommendedBudgetCategories } = await loadBudgetBackend();
      return privateJson(await addRecommendedBudgetCategories(household), 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
