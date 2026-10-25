import type { NextResponse, NextRequest } from "next/server";

import { withHouseholdApiTransaction, privateJson } from "@/lib/server/households/http";
import {
  handleRouteError,
  parseNumber,
  parsePositiveInteger,
  readJsonBody
} from "@/lib/server/http";
import { loadPantryBackend } from "@/lib/server/module-backend-loader";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    return await withHouseholdApiTransaction(request, "pantry", async household => {
      const { adjustQuantity } = await loadPantryBackend();
      const payload = await readJsonBody(request);
      const { id } = await context.params;
      const item = await adjustQuantity(household, parsePositiveInteger(id, "Item id"),
        parseNumber(payload.delta, "delta"), payload.expected_unit
      );

      if (!item) {
        return privateJson({ error: "Item not found." }, 404);
      }

      return privateJson({ item });
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
