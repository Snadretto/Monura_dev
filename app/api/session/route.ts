import type { NextResponse, NextRequest } from "next/server";

import { requireApiSession, sessionPayload } from "@/lib/server/auth";
import { privateJson } from "@/lib/server/households/http";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) return authResult.response;
    return privateJson(sessionPayload(authResult.session));
  } catch (error) {
    return handleRouteError(error);
  }
}
