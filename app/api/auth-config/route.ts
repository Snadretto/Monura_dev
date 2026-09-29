import type { NextResponse, NextRequest } from "next/server";

import {
  attachExpiredSessionCookie,
  buildAuthConfig,
  getRequestSession
} from "@/lib/server/auth";
import { privateJson } from "@/lib/server/households/http";
import { handleRouteError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { sessionId, session } = await getRequestSession(request);
    const response = privateJson(buildAuthConfig(session));

    if (sessionId && !session) attachExpiredSessionCookie(response);

    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
