export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateProductionSecurityConfig } = await import("@/lib/server/config");
    const { validateRuntimeModuleConfig } = await import("@/lib/server/module-config");
    validateRuntimeModuleConfig();
    validateProductionSecurityConfig();
    const { ensureDatabase } = await import("@/lib/server/db");
    await ensureDatabase();
  }
}
