import { NextResponse, type NextRequest } from "next/server";

import { requireApiSession } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const authResult = await requireApiSession(request);
  if ("response" in authResult) {
    return authResult.response;
  }

  return NextResponse.json({
    authenticated: true,
    user: authResult.session.user,
    logoutUrl: "/auth/logout"
  });
}
