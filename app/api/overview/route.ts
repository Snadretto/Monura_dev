import { NextResponse, type NextRequest } from "next/server";

import { requireModuleApiSession } from "@/lib/server/module-guard";
import { handleRouteError } from "@/lib/server/http";
import { computeOverview, fetchItems } from "@/lib/server/monura-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireModuleApiSession(request, "pantry");
    if ("response" in authResult) {
      return authResult.response;
    }

    return NextResponse.json(await computeOverview(await fetchItems()));
  } catch (error) {
    return handleRouteError(error);
  }
}
