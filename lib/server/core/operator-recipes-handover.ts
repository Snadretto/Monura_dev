import { createHash } from "node:crypto";
import { withCoreAdministrationTransaction, type DatabaseExecutor, type ModuleMigration } from "@/lib/server/db";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { migrationPayloadChecksum } from "@/lib/server/module-migration";
import { quoteDatabaseIdentifier as quote } from "@/lib/server/households/policy-sql";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import { PLANNING_RECIPES_HANDOVER_MIGRATION, verifyCompleteRecipeCopy } from "@/lib/server/modules/planning/recipes-handover-migration";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { LEGACY_RECIPE_TABLES, RECIPES_TABLE_PAIRS, RECIPES_TABLES, RETAINED_PLANNING_TABLES } from "@/lib/server/modules/recipes/ownership";
import { recordAdministrationAudit, requireAuditReason, requireCoreId } from "./admin-contract";
import { readRecipesHandoverState, RECIPES_HANDOVER_PREPARED, RECIPES_HANDOVER_COMPLETED } from "./recipes-handover-state";
import { verifyRecipesBackup, type RecipesBackupLocation } from "./recipes-handover-backup";

export const PLANNING_EXTRACTION_MIGRATIONS = [...PLANNING_MIGRATIONS, PLANNING_RECIPES_HANDOVER_MIGRATION] as const;
type Owner = "recipes" | "planning";
export type RecipesHandoverRequest = {
  initialize: Owner[];
  householdModuleChanges: Array<{ householdId: string; enableRecipes: boolean }>;
  reason: string;
};
const canonical = (value: unknown): unknown => value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.map(canonical) :
  value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)])) : value;
export const recipesPlanDigest = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const digest = recipesPlanDigest;
const inventory = [...LEGACY_RECIPE_TABLES, ...RECIPES_TABLES, ...RETAINED_PLANNING_TABLES];
const options = { schemaValidation: true };

export function normalizeRecipesHandoverRequest(input: RecipesHandoverRequest): RecipesHandoverRequest {
  if (!input || Object.keys(input).sort().join() !== "householdModuleChanges,initialize,reason" || !Array.isArray(input.initialize) ||
      !input.initialize.length || input.initialize.length > 2 || input.initialize.some(id => id !== "recipes" && id !== "planning") ||
      new Set(input.initialize).size !== input.initialize.length || !Array.isArray(input.householdModuleChanges) || input.householdModuleChanges.length > 10000) {
    throw new Error("Supply explicit initialization owners, Recipes household changes and audit reason only.");
  }
  const changes = input.householdModuleChanges.map(change => {
    if (!change || Object.keys(change).sort().join() !== "enableRecipes,householdId" || typeof change.enableRecipes !== "boolean") throw new Error("Explicit Recipes household choices are required.");
    return { householdId: requireCoreId(change.householdId), enableRecipes: change.enableRecipes };
  }).sort((a, b) => a.householdId.localeCompare(b.householdId));
  if (new Set(changes.map(row => row.householdId)).size !== changes.length) throw new Error("Duplicate household choice.");
  return { initialize: [...input.initialize].sort(), householdModuleChanges: changes, reason: requireAuditReason(input.reason) };
}

export async function lockRecipesMaintenance(database: DatabaseExecutor) {
  await database.query("SET LOCAL lock_timeout = '5s'");
  // Like pg_dump, refuse a filtered view instead of mistaking RLS-hidden rows
  // for an empty inventory. This does not bypass RLS; insufficient operators fail.
  await database.query("SET LOCAL row_security = off");
  await database.query("SELECT pg_advisory_xact_lock(hashtext('monura:module-migrations:planning'))");
  await database.query("SELECT pg_advisory_xact_lock(hashtext('monura:module-migrations:recipes'))");
  // Admission barrier precedes table ownership changes; Core administrative
  // mutations already share the outer transaction's administration lock.
  await database.query("LOCK TABLE monura_household_audit IN ACCESS EXCLUSIVE MODE");
  const tables = (await database.query<{ name: string }>(
    "SELECT relname AS name FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[]) ORDER BY relname", [inventory])).rows;
  if (tables.length) await database.query(`LOCK TABLE ${tables.map(row => quote(row.name)).join(",")} IN ACCESS EXCLUSIVE MODE`);
}

export async function recipesInventory(database: DatabaseExecutor) {
  const tables = [];
  for (const name of inventory) {
    const exists = Boolean((await database.query("SELECT 1 FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=$1", [name])).rows.length);
    const rows = exists ? (await database.query<{ value: string }>(`SELECT to_jsonb(t)::text AS value FROM ${quote(name)} t ORDER BY to_jsonb(t)::text`)).rows : [];
    const hash = createHash("sha256");
    for (const row of rows) hash.update(row.value).update("\n");
    tables.push({ name, exists, rowCount: rows.length, sha256: hash.digest("hex") });
  }
  const ledger = (await database.query("SELECT module_id,version,name,checksum,applied_at,duration_ms,app_revision FROM monura_module_migrations ORDER BY module_id,version")).rows;
  const core = [];
  for (const name of ["monura_identities", "monura_households", "monura_household_memberships", "monura_household_modules", "monura_legacy_household"]) {
    const rows = (await database.query(`SELECT to_jsonb(t)::text AS value FROM ${name} t ORDER BY to_jsonb(t)::text`)).rows;
    core.push({ name, sha256: digest(rows) });
  }
  // Own journal events must not stale the reviewed source plan on resumption.
  const audit = (await database.query("SELECT to_jsonb(t)::text AS value FROM monura_household_audit t WHERE action NOT IN ($1,$2) ORDER BY to_jsonb(t)::text", [RECIPES_HANDOVER_PREPARED, RECIPES_HANDOVER_COMPLETED])).rows;
  return { tables, ledger, core, auditSha256: digest(audit) };
}

export async function verifyOwnerHistory(database: DatabaseExecutor, owner: Owner, chain: readonly ModuleMigration[]) {
  for (const [index, migration] of chain.entries()) {
    if (migration.version !== index + 1 || migrationPayloadChecksum(migration.payload) !== migration.checksum) throw new Error(`Invalid owning migration chain: ${owner}.`);
  }
  const rows = (await database.query<{ version: number; name: string; checksum: string }>(
    "SELECT version,name,checksum FROM monura_module_migrations WHERE module_id=$1 ORDER BY version", [owner])).rows;
  for (const [index, row] of rows.entries()) {
    const migration = chain[index];
    if (!migration || Number(row.version) !== index + 1 || row.name !== migration.name || row.checksum.trim() !== migration.checksum) throw new Error(`Immutable ${owner} migration history differs.`);
  }
  await chain[rows.length - 1]?.verify?.(database, options);
  return rows.length;
}

export async function appendOwnerMigration(database: DatabaseExecutor, owner: Owner, migration: ModuleMigration) {
  if (migrationPayloadChecksum(migration.payload) !== migration.checksum) throw new Error("Owning migration payload checksum differs.");
  await migration.up(database); await migration.verify?.(database, options);
  await database.query("INSERT INTO monura_module_migrations (module_id,version,name,checksum,app_revision) VALUES ($1,$2,$3,$4,$5)",
    [owner, migration.version, migration.name, migration.checksum, process.env.MONURA_APP_REVISION || process.env.GITHUB_SHA || null]);
}

async function buildPlan(database: DatabaseExecutor, request: RecipesHandoverRequest) {
  const planningVersion = await verifyOwnerHistory(database, "planning", PLANNING_EXTRACTION_MIGRATIONS);
  const recipesVersion = await verifyOwnerHistory(database, "recipes", RECIPES_MIGRATIONS);
  const state = await recipesInventory(database);
  for (const [owner, version, names] of [["planning", planningVersion, [...LEGACY_RECIPE_TABLES, ...RETAINED_PLANNING_TABLES]], ["recipes", recipesVersion, RECIPES_TABLES]] as const) {
    if (!version && state.tables.some(table => names.includes(table.name as never) && table.exists)) throw new Error(`Untracked ${owner} tables require explicit recovery.`);
  }
  if (planningVersion && planningVersion !== 6 && planningVersion !== 7) throw new Error("Migrate Planning through verified v6 before ownership handover.");
  const sourcePopulated = state.tables.some(table => LEGACY_RECIPE_TABLES.includes(table.name) && table.rowCount > 0);
  if (sourcePopulated && (!request.initialize.includes("recipes") || !request.initialize.includes("planning"))) throw new Error("Populated legacy Planning requires both owners in the explicit handover.");
  if (sourcePopulated && state.tables.some(table => RECIPES_TABLES.includes(table.name) && table.rowCount > 0)) throw new Error("Recipes target collision; no merge or overwrite is permitted.");
  if (planningVersion === 6 && !request.initialize.includes("planning")) throw new Error("Existing Planning must be included in the atomic handover.");
  const households = (await database.query<{ id: string; is_active: boolean }>("SELECT id,is_active FROM monura_households ORDER BY id")).rows;
  for (const change of request.householdModuleChanges) if (!households.some(row => row.id === change.householdId)) throw new Error("Selected household does not exist.");
  if (request.householdModuleChanges.some(change => change.enableRecipes) && !request.initialize.includes("recipes")) throw new Error("Recipes grants require explicit Recipes initialization.");
  const location = (await database.query("SELECT current_database() AS database,current_schema() AS schema")).rows[0];
  const plan = { version: 1, request, location, globallyConfiguredModuleIds: getEnabledModuleIds(), planningVersion, recipesVersion,
    targetVersions: { planning: request.initialize.includes("planning") ? 7 : planningVersion, recipes: request.initialize.includes("recipes") ? 1 : recipesVersion },
    households, ...state };
  return { ...plan, planHash: digest(plan) };
}

export async function planRecipesHandover(input: RecipesHandoverRequest) {
  const request = normalizeRecipesHandoverRequest(input);
  return withCoreAdministrationTransaction(async database => {
    await lockRecipesMaintenance(database);
    const journal = await readRecipesHandoverState(database);
    if (journal.completed) throw new Error("Ownership handover is already complete; use the independent lifecycle commands.");
    const plan = await buildPlan(database, request);
    if (journal.prepared && journal.prepared.planHash !== plan.planHash) throw new Error("Prepared handover differs; restore/recover the recorded backup instead of replacing its journal.");
    return plan;
  });
}

export async function applyRecipesHandover(input: RecipesHandoverRequest, planHash: string, backupLocation: RecipesBackupLocation, writersStopped: boolean) {
  const request = normalizeRecipesHandoverRequest(input);
  if (!/^[a-f0-9]{64}$/.test(planHash) || writersStopped !== true) throw new Error("Reviewed plan hash and stopped application writers are required.");
  const backup = await verifyRecipesBackup(backupLocation);
  // Commit admission closure separately. Any later SQL/process failure leaves a
  // durable prepared journal and intact sources; retries use the exact same plan.
  await withCoreAdministrationTransaction(async database => {
    await lockRecipesMaintenance(database);
    const journal = await readRecipesHandoverState(database);
    if (journal.prepared) {
      if (journal.prepared.planHash !== planHash || digest(journal.prepared.request) !== digest(request) || digest(journal.prepared.backup) !== digest(backup)) throw new Error("Resume requires the original reviewed request, hash and verified backup.");
      return;
    }
    const plan = await buildPlan(database, request);
    if (plan.planHash !== planHash) throw new Error("Handover plan changed; review a fresh plan.");
    if (JSON.stringify(backup.configuredModuleIds) !== JSON.stringify(getEnabledModuleIds())) throw new Error("Backup configuration differs from the reviewed deployment.");
    await recordAdministrationAudit(database, null, null, RECIPES_HANDOVER_PREPARED, { request, planHash, backup, plan });
  });
  return withCoreAdministrationTransaction(async database => {
    await lockRecipesMaintenance(database);
    const journal = await readRecipesHandoverState(database);
    if (journal.completed) return { completed: true, changed: false, planHash };
    const plan = await buildPlan(database, request);
    if (plan.planHash !== planHash) throw new Error("Prepared source changed; restore/recover before proceeding.");
    if (request.initialize.includes("recipes") && !plan.recipesVersion) await appendOwnerMigration(database, "recipes", RECIPES_MIGRATIONS[0]);
    if (request.initialize.includes("planning")) {
      if (!plan.planningVersion) for (const migration of PLANNING_MIGRATIONS) await appendOwnerMigration(database, "planning", migration);
      if (plan.planningVersion !== 7) {
        if (request.initialize.includes("recipes") && plan.tables.some(table => LEGACY_RECIPE_TABLES.includes(table.name) && table.rowCount > 0)) {
          for (const [source, target] of [...RECIPES_TABLE_PAIRS].reverse()) await database.query(`INSERT INTO ${quote(target)} SELECT * FROM ${quote(source)}`);
          await verifyCompleteRecipeCopy(database);
        }
        await appendOwnerMigration(database, "planning", PLANNING_RECIPES_HANDOVER_MIGRATION);
      }
    }
    for (const change of request.householdModuleChanges) {
      const before = (await database.query<{ is_enabled: boolean }>("SELECT is_enabled FROM monura_household_modules WHERE household_id=$1 AND module_id='recipes'", [change.householdId])).rows[0]?.is_enabled ?? false;
      if (before === change.enableRecipes) continue;
      await database.query(`INSERT INTO monura_household_modules (household_id,module_id,is_enabled) VALUES ($1,'recipes',$2)
        ON CONFLICT (household_id,module_id) DO UPDATE SET is_enabled=EXCLUDED.is_enabled`, [change.householdId, change.enableRecipes]);
      await recordAdministrationAudit(database, null, change.householdId, "household.modules.changed", { source: "operator-recipes-handover", moduleId: "recipes", before, after: change.enableRecipes, reason: request.reason });
    }
    const { provisionHouseholdDatabaseRoleInTransaction } = await import("@/lib/server/households/database-role");
    const installed = (await database.query<{ module_id: string }>("SELECT DISTINCT module_id FROM monura_module_migrations ORDER BY module_id")).rows;
    await provisionHouseholdDatabaseRoleInTransaction(database, installed.map(row => row.module_id as import("@/lib/modules").ModuleId));
    await recordAdministrationAudit(database, null, null, RECIPES_HANDOVER_COMPLETED, { planHash, request, backup });
    return { completed: true, changed: true, planHash };
  });
}
