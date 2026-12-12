import type { NextRequest, NextResponse } from "next/server";
import { stockBookingWorkspaceRoute, confirmStockBookingRoute } from "@/lib/server/integrations/stock-bookings";
import { handleRouteError } from "@/lib/server/http";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    return await stockBookingWorkspaceRoute(request, "purchase");
  }
  catch (error) {
    return handleRouteError(error);
  }
}
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    return await confirmStockBookingRoute(request, "purchase");
  }
  catch (error) {
    return handleRouteError(error);
  }
}
