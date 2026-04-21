import { NextResponse, type NextRequest } from "next/server";

import {
  attachExpiredSessionCookie,
  buildAuthConfig,
  getRequestSession
} from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { sessionId, session } = await getRequestSession(request);
  const response = NextResponse.json(buildAuthConfig(session));

  if (sessionId && !session) {
    attachExpiredSessionCookie(response);
  }

  return response;
}
