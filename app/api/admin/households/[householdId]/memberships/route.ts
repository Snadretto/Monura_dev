import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { assignDirectoryMembership } from "@/lib/server/core/administration";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return administrationApi(request, async actor => {
    const { subject, revision, reason } = await administrationBody(request, ["subject", "revision", "reason"]);
    return assignDirectoryMembership(actor, { householdId: (await context.params).householdId, subject, revision, reason });
  });
}
