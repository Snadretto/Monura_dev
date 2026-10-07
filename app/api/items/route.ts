import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { fetchItems } = await loadPantryBackend();
      const { searchParams } = request.nextUrl;
      return privateJson({
        items: await fetchItems(household, {
          search: searchParams.get("search") || "",
          category: searchParams.get("category") || "all",
          location: searchParams.get("location") || "all",
          status: searchParams.get("status") || "all"
        })
      });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { createItem } = await loadPantryBackend();
      const item = await createItem(household, await readJsonBody(request));
      return privateJson({ item }, 201);
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
