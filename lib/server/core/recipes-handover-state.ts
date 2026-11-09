import type { DatabaseExecutor } from "@/lib/server/db";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { ModuleUnavailableError } from "@/lib/server/errors";
import { isModuleRuntimeReady } from "@/lib/modules";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import { PLANNING_RECIPES_HANDOVER_MIGRATION } from "@/lib/server/modules/planning/recipes-handover-migration";
import { LEGACY_RECIPE_TABLES } from "@/lib/server/modules/recipes/ownership";

export const RECIPES_HANDOVER_PREPARED = "operator.recipes-handover.prepared";
export const RECIPES_HANDOVER_COMPLETED = "operator.recipes-handover.completed";

// Core's append-only audit is the durable journal. Preparing is committed before
// schema work; completion and both owner ledgers commit with the actual transfer.
export async function readRecipesHandoverState(database: DatabaseExecutor) {
  const rows = (await database.query<{ action: string; details: Record<string, unknown> }>(
    "SELECT action,details FROM monura_household_audit WHERE action IN ($1,$2)",
    [RECIPES_HANDOVER_PREPARED, RECIPES_HANDOVER_COMPLETED])).rows;
  const prepared = rows.filter(row => row.action === RECIPES_HANDOVER_PREPARED);
  const completed = rows.filter(row => row.action === RECIPES_HANDOVER_COMPLETED);
  if (prepared.length > 1 || completed.length > 1 || (completed.length && !prepared.length) ||
      (completed.length && completed[0].details.planHash !== prepared[0].details.planHash)) {
    throw new Error("Inconsistent Recipes ownership journal; restore/recover before continuing.");
  }
  return { prepared: prepared[0]?.details, completed: completed[0]?.details };
}

export async function assertLegacyPlanningRuntime(database: DatabaseExecutor) {
  // SELECT holds ACCESS SHARE until the domain transaction ends. Prepare takes
  // ACCESS EXCLUSIVE on this Core table before committing the admission barrier.
  if ((await readRecipesHandoverState(database)).prepared) {
    throw new Error("Recipes ownership handover is in maintenance; this application's Planning runtime is not ready for the new ownership contract.");
  }
}

export async function assertRecipesInitializationAllowed(database: DatabaseExecutor) {
  const journal = await readRecipesHandoverState(database);
  if (journal.prepared && !journal.completed) await assertLegacyPlanningRuntime(database);
  const rows = (await database.query<{ version: number }>("SELECT version FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows;
  const legacy = (await database.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])", [LEGACY_RECIPE_TABLES])).rows;
  if (legacy.length || (rows.length && Number(rows.at(-1)!.version) < 7)) {
    throw new Error("Existing Planning ownership requires the reviewed offline recipes-handover.sh plan/apply before Recipes can start. No data or assignment was promoted.");
  }
}

// Fresh owning schemas and completed offline transfers use the same v7 contract.
// Existing v6 installations stay v6 until explicit ownership maintenance.
export async function assertPlanningRuntime(database: DatabaseExecutor): Promise<"legacy" | "separated"> {
  const journal = await readRecipesHandoverState(database);
  if (journal.prepared && !journal.completed) await assertLegacyPlanningRuntime(database);
  const expected = [...PLANNING_MIGRATIONS, PLANNING_RECIPES_HANDOVER_MIGRATION];
  const rows = (await database.query<{ version: number; name: string; checksum: string }>("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows;
  if (!journal.prepared && Number(rows.at(-1)?.version ?? 0) < 7) return "legacy";
  if (!isModuleRuntimeReady("recipes")) throw new ModuleUnavailableError();
  if (rows.length !== expected.length || rows.some((row,index) => Number(row.version) !== expected[index].version || row.name !== expected[index].name || row.checksum.trim() !== expected[index].checksum)) throw new ModuleUnavailableError();
  await PLANNING_RECIPES_HANDOVER_MIGRATION.verify?.(database, { schemaValidation: true });
  return "separated";
}

// Validation only: API admission never initializes schemas or infers ownership.
export async function assertRecipesOwnershipReady(database: DatabaseExecutor) {
  const journal = await readRecipesHandoverState(database);
  if (journal.prepared && !journal.completed) throw new ModuleUnavailableError();
  await assertRecipesInitializationAllowed(database);
  const rows = (await database.query<{ version: number; name: string; checksum: string }>(
    "SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='recipes' ORDER BY version")).rows;
  if (rows.length !== RECIPES_MIGRATIONS.length || rows.some((row, index) => {
    const expected = RECIPES_MIGRATIONS[index];
    return Number(row.version) !== expected.version || row.name !== expected.name || row.checksum.trim() !== expected.checksum;
  })) throw new ModuleUnavailableError();
  await RECIPES_MIGRATIONS.at(-1)?.verify?.(database, { schemaValidation: true });
}

export async function verifyRecipesRuntimeRelease(database: DatabaseExecutor) {
  if (!(await readRecipesHandoverState(database)).completed) throw new Error("Complete or resume the reviewed Recipes handover before runtime release.");
  const installed = (await database.query<{ module_id: string }>("SELECT DISTINCT module_id FROM monura_module_migrations WHERE module_id IN ('planning','recipes')")).rows.map(row => row.module_id);
  if (installed.includes("planning") && await assertPlanningRuntime(database) !== "separated") throw new Error("Planning v7 is required for Recipes runtime release.");
  if (installed.includes("recipes")) await assertRecipesOwnershipReady(database);
}
