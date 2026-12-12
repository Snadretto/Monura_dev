import { NextResponse, type NextRequest } from "next/server";
import type { StockBookingKind } from "@/lib/stock-bookings";
import { privateJson } from "@/lib/server/households/http";
import { readJsonBody } from "@/lib/server/http";
import { loadPantryBookingBackend, loadPlanningBackend, loadRecipesBackend } from "@/lib/server/module-backend-loader";
import { withRecipesIntegration } from "./recipes";
import { bookingPurpose } from "./stock-booking-proofs";
export async function stockBookingWorkspaceRoute(request: NextRequest, kind: StockBookingKind) {
  return withRecipesIntegration(request, bookingPurpose(kind), async (steps) => {
    const sources = kind === "purchase"
      ? await steps.planning(async (c) => (await loadPlanningBackend()).fetchPurchaseBookingSources(c))
      : await steps.recipes(async (c) => (await loadRecipesBackend()).fetchCookingBookingSources(c, request.nextUrl.searchParams.get("from") ?? "", request.nextUrl.searchParams.get("to") ?? ""));
    if (sources instanceof NextResponse)
      return sources;
    return steps.pantry(async (c) => privateJson({ workspace: { ...await (await loadPantryBookingBackend()).stockBookingWorkspace(c), sources } }));
  });
}
export async function confirmStockBookingRoute(request: NextRequest, kind: StockBookingKind) {
  return withRecipesIntegration(request, bookingPurpose(kind), async (steps) => {
    const payload = await readJsonBody(request);
    const previous = await steps.pantry(async (c) => (await loadPantryBookingBackend()).replayStockBooking(c, kind, payload));
    if (previous instanceof NextResponse)
      return previous;
    if (previous)
      return privateJson({ result: previous });
    // The first Pantry step validates source_id and the strict payload before this read.
    const sourceId = String(payload.source_id);
    const source = kind === "purchase"
      ? await steps.planning(async (c) => (await loadPlanningBackend()).readPurchaseBookingSource(c, sourceId))
      : await steps.recipes(async (c) => (await loadRecipesBackend()).readCookingBookingSource(c, sourceId));
    if (source instanceof NextResponse)
      return source;
    return steps.pantry(async (c) => {
      const result = await (await loadPantryBookingBackend()).confirmStockBooking(c, kind, payload, source);
      return privateJson({ result }, result.replayed ? 200 : 201);
    }, "write");
  });
}
