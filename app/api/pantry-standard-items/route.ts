import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { fetchStandardItems } = await loadPantryBackend();
      return privateJson({ items: await fetchStandardItems(household) });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { createStandardItem } = await loadPantryBackend();
      const item = await createStandardItem(household, await readJsonBody(request));
      return privateJson({ item }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
