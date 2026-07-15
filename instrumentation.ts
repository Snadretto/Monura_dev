import { validateProductionSecurityConfig } from "@/lib/server/config";
import { ensureDatabase } from "@/lib/server/db";
import { validateRuntimeModuleConfig } from "@/lib/server/module-config";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    validateRuntimeModuleConfig();
    validateProductionSecurityConfig();
    await ensureDatabase();
  }
}
