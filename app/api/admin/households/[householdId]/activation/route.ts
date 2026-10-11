import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { setHouseholdActive } from "@/lib/server/core/administration";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ householdId: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  return administrationApi(request, async actor => {
    const { active, revision, reason } = await administrationBody(request, ["active", "revision", "reason"]);
    return setHouseholdActive(actor, { householdId: (await context.params).householdId, active, revision, reason });
  });
}
