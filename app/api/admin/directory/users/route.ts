import type { NextRequest } from "next/server";
import { administrationApi } from "@/lib/server/core/admin-http";
import { searchAssignableUsers } from "@/lib/server/core/administration";
import { administrationOffset } from "@/lib/server/core/household-administration";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return administrationApi(request, actor => searchAssignableUsers(actor, request.nextUrl.searchParams.get("search"),
    administrationOffset(request.nextUrl.searchParams.get("first") ?? 0)));
}
