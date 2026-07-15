import type { NextRequest } from "next/server";

import type { ModuleId } from "@/lib/modules/catalog";
import { requireApiSession } from "@/lib/server/auth";
import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleEnabled } from "@/lib/server/module-config";

export async function requireModuleApiSession(request: NextRequest, moduleId: ModuleId) {
  const authResult = await requireApiSession(request);
  if ("response" in authResult) {
    return authResult;
  }

  if (!isModuleEnabled(moduleId)) {
    throw new ModuleUnavailableError();
  }

  return authResult;
}
