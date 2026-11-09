import type { DatabaseExecutor } from "@/lib/server/db";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { ModuleUnavailableError } from "@/lib/server/errors";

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

// Validation only: API admission never initializes schemas or infers ownership.
export async function assertRecipesOwnershipReady(database: DatabaseExecutor) {
  if (!(await readRecipesHandoverState(database)).completed) throw new ModuleUnavailableError();
  const rows = (await database.query<{ version: number; name: string; checksum: string }>(
    "SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='recipes' ORDER BY version")).rows;
  if (rows.length !== RECIPES_MIGRATIONS.length || rows.some((row, index) => {
    const expected = RECIPES_MIGRATIONS[index];
    return Number(row.version) !== expected.version || row.name !== expected.name || row.checksum.trim() !== expected.checksum;
  })) throw new ModuleUnavailableError();
  await RECIPES_MIGRATIONS.at(-1)?.verify?.(database, { schemaValidation: true });
}
