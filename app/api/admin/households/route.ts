import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { createHousehold, listHouseholdAdministration } from "@/lib/server/core/household-administration";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return administrationApi(request, actor => listHouseholdAdministration(actor, request.nextUrl.searchParams.get("first") ?? 0));
}

export async function POST(request: NextRequest) {
  return administrationApi(request, async actor => {
    const { name, moduleIds, reason } = await administrationBody(request, ["name", "moduleIds", "reason"]);
    return createHousehold(actor, { name, moduleIds, reason });
  }, 201);
}
