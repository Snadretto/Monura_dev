import type { NextRequest } from "next/server";

import { handleLogout } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return handleLogout(request);
}
