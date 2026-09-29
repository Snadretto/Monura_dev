import type { NextRequest } from "next/server";

import type { ModuleId } from "@/lib/modules/catalog";
import { captureHouseholdSession, requireApiSession } from "@/lib/server/auth";
import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";

export async function requireModuleApiSession(request: NextRequest, moduleId: ModuleId) {
  const authResult = await requireApiSession(request);
  if ("response" in authResult) {
    return authResult;
  }

  if (!isModuleEnabled(moduleId)) {
    throw new ModuleUnavailableError();
  }

  const snapshot = captureHouseholdSession(authResult.sessionId, request.headers.get("X-Monura-Context"));
  const manifest = await getAuthorizedHouseholdManifest(snapshot.identity, snapshot.householdId);
  if (!manifest.enabledModuleIds.includes(moduleId)) throw new ModuleUnavailableError();

  // These routes still invoke global single-household services. Never admit a
  // tenant request to them. #59–#61 replace this guard AND their services with
  // withHouseholdApiTransaction and context-bound database/file access.
  throw new ModuleUnavailableError();
}
