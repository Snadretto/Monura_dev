import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";
import { handleRouteError } from "@/lib/server/http";
import { computeOverview, fetchItems } from "@/lib/server/monura-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) {
      return authResult.response;
    }

    return NextResponse.json(await computeOverview(await fetchItems()));
  } catch (error) {
    return handleRouteError(error);
  }
}
