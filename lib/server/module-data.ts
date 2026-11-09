import { createHash } from "node:crypto";

import { isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import {
  ensureCoreDatabase,
  getDatabasePool,
  invalidateModuleDatabaseReadiness,
  withRecipesMaintenanceTransaction,
  type DatabaseExecutor,
  withModuleMaintenanceTransaction
} from "@/lib/server/db";
import { isModuleEnabled } from "@/lib/server/module-config";
import { BUDGET_OWNED_TABLES } from "@/lib/server/modules/budget/migrations";
import { PANTRY_OWNED_TABLES } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_OWNED_TABLES } from "@/lib/server/modules/planning/migrations";
import { VEHICLES_OWNED_TABLES } from "@/lib/server/modules/vehicles/migrations";
import { RECIPES_OWNED_TABLES } from "@/lib/server/modules/recipes/migrations";
import { RETAINED_PLANNING_TABLES, RECIPES_TABLES } from "@/lib/server/modules/recipes/ownership";
import { readRecipesHandoverState, assertRecipesInitializationAllowed, assertRecipesOwnershipReady, assertPlanningRuntime } from "@/lib/server/core/recipes-handover-state";
import { inspectModuleFiles, purgeModuleFiles, type ModuleFileStoreSummary } from "@/lib/server/module-files";

const MODULE_OWNED_TABLES: Record<ModuleId, readonly string[]> = {
  pantry: PANTRY_OWNED_TABLES,
  planning: PLANNING_OWNED_TABLES,
  budget: BUDGET_OWNED_TABLES,
  vehicles: VEHICLES_OWNED_TABLES,
  recipes: RECIPES_OWNED_TABLES
};

export type ModuleDataTable = {
  name: string;
  exists: boolean;
  rowCount: number;
};

export type ModuleDataPurgePlan = {
  scope: "all-households";
  moduleId: ModuleId;
  tables: ModuleDataTable[];
  appliedMigrationVersions: number[];
  fileStore: ModuleFileStoreSummary;
  planHash: string;
};

export function getModuleOwnedTables(moduleId: ModuleId): readonly string[] {
  return [...MODULE_OWNED_TABLES[moduleId]];
}

// Registration and schema readiness are separate. Role provisioning must neither
// grant nonexistent pending tables nor demand retired Planning intermediates.
export async function getModuleOwnedTablesForDatabase(database: DatabaseExecutor, moduleId: ModuleId): Promise<readonly string[]> {
  if (moduleId === "planning" || moduleId === "recipes") {
    const rows = (await database.query<{ version: number }>("SELECT version FROM monura_module_migrations WHERE module_id=$1 ORDER BY version DESC LIMIT 1", [moduleId])).rows;
    if (moduleId === "recipes" && !rows.length) return [];
    if (moduleId === "planning" && Number(rows[0]?.version) === 7) return RETAINED_PLANNING_TABLES;
  }
  return getModuleOwnedTables(moduleId);
}

function assertModuleDisabled(moduleId: ModuleId): void {
  if (!isModuleRuntimeReady(moduleId)) throw new Error("This module is registered but not available for data maintenance yet.");
  if (isModuleEnabled(moduleId)) {
    throw new Error(`Module ${moduleId} must be disabled before its data can be purged.`);
  }
}

function buildPlanHash(
  moduleId: ModuleId,
  tables: ModuleDataTable[],
  appliedMigrationVersions: number[],
  fileStore: ModuleFileStoreSummary
): string {
  return createHash("sha256")
    .update(JSON.stringify({ scope: "all-households", moduleId, tables, appliedMigrationVersions, fileStore }))
    .digest("hex");
}

async function buildModuleDataPurgePlan(
  database: DatabaseExecutor,
  moduleId: ModuleId
): Promise<ModuleDataPurgePlan> {
  if (moduleId === "planning" || moduleId === "recipes") {
    const journal = await readRecipesHandoverState(database);
    if (journal.prepared && !journal.completed) throw new Error("Resume the prepared Recipes handover before module lifecycle operations.");
    if (moduleId === "recipes") {
      await assertRecipesInitializationAllowed(database);
      const own = (await database.query("SELECT version FROM monura_module_migrations WHERE module_id='recipes' ORDER BY version")).rows;
      if (own.length) await assertRecipesOwnershipReady(database);
      else if ((await database.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])",[RECIPES_TABLES])).rows.length) throw new Error("Untracked Recipes tables require explicit recovery.");
      const planning = (await database.query<{ version: number }>("SELECT version FROM monura_module_migrations WHERE module_id='planning' ORDER BY version DESC LIMIT 1")).rows;
      if (Number(planning[0]?.version) >= 7 && (await database.query("SELECT 1 FROM planning_procurement_runs WHERE status='active' LIMIT 1")).rows.length) {
        throw new Error("Resolve active Planning procurement runs explicitly before Recipes purge.");
      }
    } else {
      await assertPlanningRuntime(database);
    }
  }
  const tables: ModuleDataTable[] = [];
  for (const tableName of await getModuleOwnedTablesForDatabase(database,moduleId)) {
    const table = await database.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name = $1`,
      [tableName]
    );
    const exists = Boolean(table.rows[0]);
    let rowCount = 0;
    if (exists) {
      const count = await database.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM ${tableName}`
      );
      rowCount = Number(count.rows[0]?.total || 0);
    }
    tables.push({ name: tableName, exists, rowCount });
  }

  const migrations = await database.query<{ version: number }>(
    `SELECT version
     FROM monura_module_migrations
     WHERE module_id = $1
     ORDER BY version ASC`,
    [moduleId]
  );
  const appliedMigrationVersions = migrations.rows.map((row) => Number(row.version));
  const fileStore = await inspectModuleFiles(moduleId);

  return {
    scope: "all-households",
    moduleId,
    tables,
    appliedMigrationVersions,
    fileStore,
    planHash: buildPlanHash(moduleId, tables, appliedMigrationVersions, fileStore)
  };
}

export async function planModuleDataPurge(moduleId: ModuleId): Promise<ModuleDataPurgePlan> {
  assertModuleDisabled(moduleId);
  await ensureCoreDatabase();
  if (moduleId === "planning" || moduleId === "recipes") return withRecipesMaintenanceTransaction(database => buildModuleDataPurgePlan(database,moduleId));
  return buildModuleDataPurgePlan(getDatabasePool(), moduleId);
}

export async function purgeModuleData(
  moduleId: ModuleId,
  expectedPlanHash: string
): Promise<ModuleDataPurgePlan> {
  assertModuleDisabled(moduleId);
  if (!/^[a-f0-9]{64}$/.test(expectedPlanHash)) {
    throw new Error("A valid purge plan hash is required.");
  }

  const maintenance = moduleId === "planning" || moduleId === "recipes" ? withRecipesMaintenanceTransaction : <T>(work: (database: DatabaseExecutor) => Promise<T>) => withModuleMaintenanceTransaction(moduleId,work);
  const appliedPlan = await maintenance(async (database) => {
    assertModuleDisabled(moduleId);
    const currentPlan = await buildModuleDataPurgePlan(database, moduleId);
    if (currentPlan.planHash !== expectedPlanHash) {
      throw new Error("Module data changed after the purge plan was created.");
    }

    // Drop the verified allowlist together: receipt/transaction references form a
    // cycle. Dependencies outside this module still prevent purge.
    const existingTables = currentPlan.tables.filter(table => table.exists);
    if (existingTables.length) {
      await database.query(`DROP TABLE ${existingTables.map(table => table.name).join(", ")}`);
    }
    await database.query("DELETE FROM monura_module_migrations WHERE module_id = $1", [
      moduleId
    ]);
    return currentPlan;
  });

  invalidateModuleDatabaseReadiness(moduleId);
  await purgeModuleFiles(moduleId);
  return appliedPlan;
}
