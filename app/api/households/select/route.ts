import type { NextRequest, NextResponse } from "next/server";

import { requireApiSession, selectSessionHousehold } from "@/lib/server/auth";
import { ValidationError } from "@/lib/server/errors";
import { assertSessionMutation, HOUSEHOLD_REVISION_HEADER, privateJson } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireApiSession(request);
    if ("response" in auth) return auth.response;
    assertSessionMutation(request, auth.session);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new ValidationError("A JSON selection is required.");
    }
    const body = await readJsonBody(request);
    if (Object.keys(body).some(key => key !== "householdId")) throw new ValidationError("Unexpected selection field.");
    const selected = await selectSessionHousehold(auth.sessionId, body.householdId, request.headers.get(HOUSEHOLD_REVISION_HEADER));
    return privateJson(selected);
  } catch (error) {
    return handleRouteError(error);
  }
}
