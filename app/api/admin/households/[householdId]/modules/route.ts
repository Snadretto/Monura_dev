import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { setHouseholdModules } from "@/lib/server/core/administration";
import { requireAuditReason } from "@/lib/server/core/admin-contract";
import { ValidationError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ householdId: string }> };

export async function PUT(request: NextRequest, context: Context) {
  return administrationApi(request, async actor => {
    const { moduleIds, revision, reason } = await administrationBody(request, ["moduleIds", "revision", "reason"]);
    if (typeof revision !== "string") throw new ValidationError("An administration revision is required.");
    return setHouseholdModules(actor, { householdId: (await context.params).householdId, moduleIds,
      revision, reason: requireAuditReason(reason) });
  });
}
