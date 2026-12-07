import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { loadPantryBookingBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError } from "@/lib/server/http";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async (c) => privateJson({ workspace: { ...await (await loadPantryBookingBackend()).stockBookingWorkspace(c), sources: [] } }));
  }
  catch (error) {
    return handleRouteError(error);
  }
}
