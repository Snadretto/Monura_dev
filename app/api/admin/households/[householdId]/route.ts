import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { getHouseholdAdministration, renameHousehold } from "@/lib/server/core/household-administration";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ householdId: string }> };

export async function GET(request: NextRequest, context: Context) {
  return administrationApi(request, async actor => getHouseholdAdministration(actor, (await context.params).householdId));
}

export async function PATCH(request: NextRequest, context: Context) {
  return administrationApi(request, async actor => {
    const { name, revision, reason } = await administrationBody(request, ["name", "revision", "reason"]);
    return renameHousehold(actor, (await context.params).householdId, { name, revision, reason });
  });
}
