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

  // Retired preliminary guard: all domain routes now use the transaction entry.
  // Keep this fail-closed for any forgotten or future caller; checking membership
  // alone never authorizes global SQL or file access.
  throw new ModuleUnavailableError();
}
