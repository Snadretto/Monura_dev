import path from "node:path";
import { fileURLToPath } from "node:url";

import { closeDatabasePool, ensureDatabase, withRecipesMaintenanceTransaction } from "@/lib/server/db";
import { verifyRecipesRuntimeRelease } from "@/lib/server/core/recipes-handover-state";
import {
  planModuleDataPurge,
  purgeModuleData,
  type ModuleDataPurgePlan
} from "@/lib/server/module-data";
import { isKnownModuleId, isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { provisionHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { assertLegacyOwnershipConfirmed } from "@/lib/server/households/legacy-ownership";

export type ModuleMaintenanceCommand =
  | { kind: "verify" | "verify-recipes-release" }
  | { kind: "plan"; moduleId: ModuleId }
  | { kind: "apply"; moduleId: ModuleId; expectedPlanHash: string };

function usage(): never {
  throw new Error(
    "Usage: module-maintenance.mjs plan <pantry|planning|budget|vehicles|recipes> | " +
      "apply <pantry|planning|budget|vehicles|recipes> <64-character-plan-hash> | verify"
  );
}

function requireModuleId(value: string | undefined): ModuleId {
  if (!isKnownModuleId(value)) {
    throw new Error(
      `Unknown module ${JSON.stringify(value || "")}. Expected pantry, planning, budget, vehicles, or recipes.`
    );
  }
  return value;
}

export function planIsEmpty(plan: ModuleDataPurgePlan): boolean {
  return (
    plan.appliedMigrationVersions.length === 0 &&
    plan.tables.every((table) => !table.exists) &&
    plan.fileStore.fileCount === 0
  );
}

function printPlan(plan: ModuleDataPurgePlan): void {
  process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  process.stdout.write(`MONURA_PURGE_PLAN_HASH=${plan.planHash}\n`);
  process.stdout.write(`MONURA_PURGE_PLAN_EMPTY=${planIsEmpty(plan) ? "true" : "false"}\n`);
}

export function parseMaintenanceCommand(args: string[]): ModuleMaintenanceCommand {
  const [command, rawModuleId, expectedPlanHash, ...extraArguments] = args;
  if (extraArguments.length > 0) usage();

  if (command === "verify" || command === "verify-recipes-release") {
    if (rawModuleId !== undefined || expectedPlanHash !== undefined) usage();
    return { kind: command };
  }

  const moduleId = requireModuleId(rawModuleId);
  switch (command) {
    case "plan":
      if (expectedPlanHash !== undefined) usage();
      return { kind: "plan", moduleId };
    case "apply":
      if (!expectedPlanHash) usage();
      if (!/^[a-f0-9]{64}$/.test(expectedPlanHash)) {
        throw new Error("A valid 64-character lowercase purge plan hash is required.");
      }
      return { kind: "apply", moduleId, expectedPlanHash };
    default:
      usage();
  }
}

async function main(command = parseMaintenanceCommand(process.argv.slice(2))): Promise<void> {
  switch (command.kind) {
    case "verify-recipes-release":
    case "verify": {
      const enabledModuleIds = getEnabledModuleIds();
      if (command.kind === "verify-recipes-release") await withRecipesMaintenanceTransaction(verifyRecipesRuntimeRelease);
      await assertLegacyOwnershipConfirmed();
      await ensureDatabase(enabledModuleIds);
      await provisionHouseholdDatabaseRole(enabledModuleIds);
      if (command.kind === "verify-recipes-release") {
        await withRecipesMaintenanceTransaction(verifyRecipesRuntimeRelease);
      }
      const pendingModuleIds = enabledModuleIds.filter(id => !isModuleRuntimeReady(id));
      process.stdout.write(
        `${JSON.stringify({ verified: true, enabledModuleIds, ...(pendingModuleIds.length ? {
          pendingModuleIds, runtimeModuleIds: enabledModuleIds.filter(isModuleRuntimeReady)
        } : {}) })}\n`
      );
      return;
    }
    case "plan":
      printPlan(await planModuleDataPurge(command.moduleId));
      return;
    case "apply": {
      const appliedPlan = await purgeModuleData(
        command.moduleId,
        command.expectedPlanHash
      );
      process.stdout.write(`${JSON.stringify({ purged: true, appliedPlan }, null, 2)}\n`);
      return;
    }
  }
}

async function runCli(): Promise<void> {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Module maintenance failed.";
    process.stderr.write(`ERROR: ${message}\n`);
    process.exitCode = 1;
  } finally {
    try {
      await closeDatabasePool();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Database shutdown failed.";
      process.stderr.write(`ERROR: ${message}\n`);
      process.exitCode = 1;
    }
  }
}

const executedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (executedFile === fileURLToPath(import.meta.url)) {
  await runCli();
}
