import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { loadPantryBookingBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest, context: {
  params: Promise<{
    id: string;
  }>;
}): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async (c) => {
      const result = await (await loadPantryBookingBackend()).correctStockBooking(c, (await context.params).id, await readJsonBody(request), true);
      return result ? privateJson({ result }) : privateJson({ error: "Stock booking not found." }, 404);
    });
  }
  catch (error) {
    return handleRouteError(error);
  }
}
