import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError } from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { computeOverview, fetchItems } = await loadPantryBackend();
      return privateJson(await computeOverview(household, await fetchItems(household)));
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
