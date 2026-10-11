import type { NextRequest } from "next/server";
import { administrationApi, administrationBody } from "@/lib/server/core/admin-http";
import { createUser } from "@/lib/server/core/user-provisioning";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return administrationApi(request, async actor => {
    const { username, firstName, lastName, email, temporaryPassword, reason } = await administrationBody(request,
      ["username", "firstName", "lastName", "email", "temporaryPassword", "reason"]);
    return createUser(actor, { username, firstName, lastName, email, temporaryPassword, reason });
  }, 201);
}
