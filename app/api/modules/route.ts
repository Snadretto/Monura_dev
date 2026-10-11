import type { NextResponse, NextRequest } from "next/server";

import { captureHouseholdSession, requireApiSession } from "@/lib/server/auth";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";
import { HOUSEHOLD_REVISION_HEADER, privateJson } from "@/lib/server/households/http";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const authResult = await requireApiSession(request);
    if ("response" in authResult) return authResult.response;
    const snapshot = captureHouseholdSession(authResult.sessionId, request.headers.get(HOUSEHOLD_REVISION_HEADER));
    return privateJson(await getAuthorizedHouseholdManifest(snapshot.identity, snapshot.householdId));
  } catch (error) {
    return handleRouteError(error);
  }
}
