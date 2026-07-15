import { validateProductionSecurityConfig } from "@/lib/server/config";
import { validateRuntimeModuleConfig } from "@/lib/server/module-config";

export function register(): void {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    validateRuntimeModuleConfig();
    validateProductionSecurityConfig();
  }
}
