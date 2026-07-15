import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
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
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    const { adjustQuantity } = await loadPantryBackend();
    const payload = await readJsonBody(request);
    const { id } = await context.params;
    const item = await adjustQuantity(
      parsePositiveInteger(id, "Item id"),
      parseNumber(payload.delta, "delta")
    );

    if (!item) {
      return NextResponse.json({ error: "Item not found." }, { status: 404 });
    }

    return NextResponse.json({ item });
  } catch (error) {
    return handleRouteError(error);
  }
}
