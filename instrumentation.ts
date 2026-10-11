export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateProductionSecurityConfig } = await import("@/lib/server/config");
    const { validateRuntimeModuleConfig } = await import("@/lib/server/module-config");
    validateRuntimeModuleConfig();
    validateProductionSecurityConfig();
    const { ensureDatabase } = await import("@/lib/server/db");
    if (process.env.NODE_ENV === "production") {
      const { assertLegacyOwnershipConfirmed } = await import("@/lib/server/households/legacy-ownership");
      await assertLegacyOwnershipConfirmed();
    }
    await ensureDatabase();
    if (process.env.NODE_ENV === "production") {
      const { verifyHouseholdDatabaseRole } = await import("@/lib/server/households/database-role");
      await verifyHouseholdDatabaseRole();
    }
  }
}
