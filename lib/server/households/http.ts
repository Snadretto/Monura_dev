import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import type { ModuleId } from "@/lib/modules";
import { captureHouseholdSession, requireApiSession, type ServerSession } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { AuthorizationError, ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";
import { withHouseholdTransaction, type HouseholdContext, type HouseholdTransactionOptions } from "@/lib/server/households/context";

export const HOUSEHOLD_REVISION_HEADER = "X-Monura-Context";
export const SESSION_CSRF_HEADER = "X-Monura-CSRF";

export function privateJson(payload: unknown, status = 200): NextResponse {
  return NextResponse.json(payload, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}

export function assertSessionMutation(request: NextRequest, session: Pick<ServerSession, "csrfToken">): void {
  const token = request.headers.get(SESSION_CSRF_HEADER) || "";
  const expected = session.csrfToken;
  // Trust configured external origin, not Host/X-Forwarded-* from a request.
  if (request.headers.get("origin") !== new URL(KEYCLOAK_REDIRECT_URI).origin ||
      request.headers.get("sec-fetch-site") === "cross-site" || !expected ||
      Buffer.byteLength(token) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) throw new AuthorizationError();
}

// Converted routes must put ALL domain work inside this callback. The old
// guard cannot safely return an authorization flag then run global services.
export async function withHouseholdApiTransaction<T>(
  request: NextRequest, moduleId: ModuleId, callback: (context: HouseholdContext) => Promise<T>,
  options: Pick<HouseholdTransactionOptions, "access" | "requiredModuleIds" | "coordination"> = {}
): Promise<T | NextResponse> {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth.response;
  if (!isModuleEnabled(moduleId)) throw new ModuleUnavailableError();
  if (!["GET", "HEAD"].includes(request.method)) assertSessionMutation(request, auth.session);
  const revision = request.headers.get(HOUSEHOLD_REVISION_HEADER);
  const snapshot = captureHouseholdSession(auth.sessionId, revision);
  return withHouseholdTransaction(snapshot, moduleId, snapshot.revision, callback, (moduleId === "recipes" || moduleId === "planning" || options.coordination) ? {
    ...options,
    access: options.access ?? (["GET", "HEAD"].includes(request.method) ? "read" : "write"), signal: request.signal,
    assertCurrent: () => { captureHouseholdSession(auth.sessionId, snapshot.revision); }
  } : {});
}

// Administration remains reachable without household selection/membership.
// Actual mutations must still use #56's transactional authorization services.
export async function requireInstanceAdminApiSession(request: NextRequest) {
  const auth = await requireApiSession(request);
  if ("response" in auth) return auth;
  if (!auth.session.isInstanceAdmin) throw new AuthorizationError();
  if (!["GET", "HEAD"].includes(request.method)) assertSessionMutation(request, auth.session);
  return auth;
}
