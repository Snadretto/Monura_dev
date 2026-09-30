import type { NextRequest } from "next/server";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { privateJson, requireInstanceAdminApiSession } from "@/lib/server/households/http";
import { handleRouteError, readJsonBody } from "@/lib/server/http";
import { ValidationError } from "@/lib/server/errors";

export async function administrationApi(request: NextRequest, work: (actor: SubjectIdentity) => Promise<unknown>, status = 200) {
  try {
    const auth = await requireInstanceAdminApiSession(request);
    if ("response" in auth) return auth.response;
    return privateJson(await work(auth.session.identity), status);
  } catch (error) { return handleRouteError(error); }
}

export async function administrationBody(request: NextRequest, fields: readonly string[]): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ValidationError("An explicit JSON administration request is required.");
  }
  const body = await readJsonBody(request);
  if (Object.keys(body).some(field => !fields.includes(field)) || fields.some(field => !(field in body))) {
    throw new ValidationError("Missing or unexpected administration fields.");
  }
  return body;
}
