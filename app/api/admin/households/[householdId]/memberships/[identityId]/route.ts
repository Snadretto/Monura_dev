import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { setHouseholdMembership } from "@/lib/server/core/administration";
import { requireAuditReason } from "@/lib/server/core/admin-contract";
import { ValidationError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; identityId: string }> }) {
  return administrationApi(request, async actor => {
    const { revision, reason } = await administrationBody(request, ["revision", "reason"]);
    if (typeof revision !== "string") throw new ValidationError("An administration revision is required.");
    return setHouseholdMembership(actor, { ...await context.params, active: false, revision, reason: requireAuditReason(reason) });
  });
}
