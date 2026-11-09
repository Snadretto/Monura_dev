import { withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { RECIPES_TABLES, RETAINED_PLANNING_TABLES, LEGACY_RECIPE_TABLES } from "@/lib/server/modules/recipes/ownership";
import { recordAdministrationAudit, requireAuditReason } from "./admin-contract";
import { readRecipesHandoverState } from "./recipes-handover-state";
import { verifyRecipesBackup, type RecipesBackupLocation } from "./recipes-handover-backup";
import { appendOwnerMigration, lockRecipesMaintenance, PLANNING_EXTRACTION_MIGRATIONS, recipesInventory, recipesPlanDigest, verifyOwnerHistory } from "./operator-recipes-handover";

export type RecipesLifecycleRequest = { moduleId: "planning" | "recipes"; operation: "purge" | "reinstall"; reason: string };
export function normalizeRecipesLifecycleRequest(input: RecipesLifecycleRequest): RecipesLifecycleRequest {
  if (!input || Object.keys(input).sort().join() !== "moduleId,operation,reason" ||
      !["planning", "recipes"].includes(input.moduleId) || !["purge", "reinstall"].includes(input.operation)) {
    throw new Error("Explicit Planning/Recipes lifecycle target, operation and reason are required.");
  }
  return { moduleId: input.moduleId, operation: input.operation, reason: requireAuditReason(input.reason) };
}
async function buildPlan(database: DatabaseExecutor, request: RecipesLifecycleRequest) {
  const journal = await readRecipesHandoverState(database);
  if (!journal.completed) throw new Error("Complete the verified ownership handover before independent lifecycle operations.");
  const planningVersion = await verifyOwnerHistory(database, "planning", PLANNING_EXTRACTION_MIGRATIONS);
  const recipesVersion = await verifyOwnerHistory(database, "recipes", RECIPES_MIGRATIONS);
  const state = await recipesInventory(database);
  if (state.tables.some(row => LEGACY_RECIPE_TABLES.includes(row.name) && row.exists)) throw new Error("Legacy ownership intermediates remain; lifecycle is blocked.");
  for (const [names, version] of [[RECIPES_TABLES, recipesVersion], [RETAINED_PLANNING_TABLES, planningVersion]] as const) {
    if (!version && state.tables.some(row => names.includes(row.name as never) && row.exists)) throw new Error("Untracked owner schema blocks lifecycle.");
  }
  if (request.operation === "purge") {
    // Raw configuration is required: rollout-blocked is not equivalent to disabled.
    if (getEnabledModuleIds().includes(request.moduleId)) throw new Error("Disable the exact configured module before purge.");
    if (request.moduleId === "recipes" && planningVersion &&
        (await database.query("SELECT 1 FROM planning_procurement_runs WHERE status='active' LIMIT 1")).rows.length) {
      throw new Error("Resolve active Planning procurement runs explicitly before Recipes purge.");
    }
  }
  const location = (await database.query("SELECT current_database() AS database,current_schema() AS schema")).rows[0];
  const plan = { version: 1, scope: "all-households", location, request, globallyConfiguredModuleIds: getEnabledModuleIds(), planningVersion, recipesVersion, ...state };
  return { ...plan, planHash: recipesPlanDigest(plan) };
}
export async function planRecipesLifecycle(input: RecipesLifecycleRequest) {
  const request = normalizeRecipesLifecycleRequest(input);
  return withCoreAdministrationTransaction(async database => { await lockRecipesMaintenance(database); return buildPlan(database, request); });
}
export async function applyRecipesLifecycle(input: RecipesLifecycleRequest, planHash: string, backupLocation: RecipesBackupLocation, writersStopped: boolean) {
  const request = normalizeRecipesLifecycleRequest(input);
  if (!/^[a-f0-9]{64}$/.test(planHash) || writersStopped !== true) throw new Error("Reviewed lifecycle hash and stopped application writers are required.");
  const backup = await verifyRecipesBackup(backupLocation);
  return withCoreAdministrationTransaction(async database => {
    await lockRecipesMaintenance(database);
    const plan = await buildPlan(database, request);
    if (plan.planHash !== planHash) throw new Error("Lifecycle plan changed; review a fresh plan.");
    if (JSON.stringify(backup.configuredModuleIds) !== JSON.stringify(getEnabledModuleIds())) throw new Error("Backup module configuration differs.");
    const version = request.moduleId === "recipes" ? plan.recipesVersion : plan.planningVersion;
    if (request.operation === "purge") {
      if (version) {
        const tables = request.moduleId === "recipes" ? RECIPES_TABLES : RETAINED_PLANNING_TABLES;
        await database.query(`DROP TABLE ${tables.join(",")}`); // Never CASCADE into the other owner or Core.
        await database.query("DELETE FROM monura_module_migrations WHERE module_id=$1", [request.moduleId]);
      }
    } else if (!version) {
      for (const migration of request.moduleId === "recipes" ? RECIPES_MIGRATIONS : PLANNING_EXTRACTION_MIGRATIONS) {
        await appendOwnerMigration(database, request.moduleId, migration);
      }
      const { provisionHouseholdDatabaseRoleInTransaction } = await import("@/lib/server/households/database-role");
      const installed = (await database.query<{ module_id: import("@/lib/modules").ModuleId }>("SELECT DISTINCT module_id FROM monura_module_migrations ORDER BY module_id")).rows;
      await provisionHouseholdDatabaseRoleInTransaction(database, installed.map(row => row.module_id));
    }
    const changed = request.operation === "purge" ? Boolean(version) : !version;
    if (changed) await recordAdministrationAudit(database, null, null, `operator.recipes-lifecycle.${request.operation}`, { request, planHash, backup });
    return { completed: true, changed, moduleId: request.moduleId, operation: request.operation };
  });
}
