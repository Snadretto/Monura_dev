import type { NextRequest, NextResponse } from "next/server";
import { privateJson, withHouseholdApiTransaction } from "@/lib/server/households/http";
import { loadPantryBookingBackend } from "@/lib/server/module-backend-loader";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
export const dynamic = "force-dynamic";
type Params = {
  params: Promise<{
    id: string;
  }>;
};
export async function GET(request: NextRequest, context: Params): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async (c) => {
      const before = request.nextUrl.searchParams.get("before_revision");
      const booking = await (await loadPantryBookingBackend()).getStockBooking(c, (await context.params).id, before === null ? undefined : Number(before));
      return booking ? privateJson({ booking }) : privateJson({ error: "Stock booking not found." }, 404);
    });
  }
  catch (error) {
    return handleRouteError(error);
  }
}
export async function PUT(request: NextRequest, context: Params): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async (c) => {
      const result = await (await loadPantryBookingBackend()).correctStockBooking(c, (await context.params).id, await readJsonBody(request));
      return result ? privateJson({ result }) : privateJson({ error: "Stock booking not found." }, 404);
    });
  }
  catch (error) {
    return handleRouteError(error);
  }
}
