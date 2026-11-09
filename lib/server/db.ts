import { Pool, type PoolConfig, type QueryResultRow } from "pg";

import { isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import { applyCoreMigrations } from "@/lib/server/core/migration-runner";
import { assertOutsideHouseholdWork } from "@/lib/server/households/execution-scope";
import { BUDGET_MIGRATIONS } from "@/lib/server/modules/budget/migrations";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_MIGRATIONS, PLANNING_OWNED_TABLES } from "@/lib/server/modules/planning/migrations";
import { PLANNING_RUNTIME_MIGRATIONS } from "@/lib/server/modules/planning/runtime-migrations";
import { VEHICLES_MIGRATIONS } from "@/lib/server/modules/vehicles/migrations";
import { RECIPES_MIGRATIONS } from "@/lib/server/modules/recipes/migrations";
import { assertLegacyPlanningRuntime, assertRecipesInitializationAllowed, readRecipesHandoverState } from "@/lib/server/core/recipes-handover-state";
import { RECIPES_TABLES } from "@/lib/server/modules/recipes/ownership";
import {
  DB_CONNECT_TIMEOUT,
  DB_DSN,
  DB_HOST,
  DB_NAME,
  DB_PASSWORD,
  DB_PORT,
  DB_SSLMODE,
  DB_USER
} from "@/lib/server/config";
import { ModuleUnavailableError } from "@/lib/server/errors";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { migrationPayloadChecksum } from "@/lib/server/module-migration";

export type DatabaseRow = QueryResultRow & Record<string, unknown>;

export type DatabaseQueryResult<T extends DatabaseRow = DatabaseRow> = {
  rows: T[];
  rowCount: number | null;
};

export type DatabaseExecutor = {
  query<T extends DatabaseRow = DatabaseRow>(
    text: string,
    params?: readonly unknown[]
  ): Promise<DatabaseQueryResult<T>>;
};

export type DatabaseConnection = DatabaseExecutor & {
  release(discard?: boolean): void;
};

export type DatabasePool = DatabaseExecutor & {
  connect(): Promise<DatabaseConnection>;
  end?(): Promise<void>;
};

export type DatabaseTestOptions = {
  advisoryLocks?: boolean;
  schemaValidation?: boolean;
};

export type MigrationVerificationOptions = {
  schemaValidation: boolean;
};

export type ModuleMigration = {
  version: number;
  name: string;
  checksum: string;
  payload: string;
  up(database: DatabaseExecutor): Promise<void>;
  verify?(
    database: DatabaseExecutor,
    options: MigrationVerificationOptions
  ): Promise<void>;
};

type AppliedModuleMigration = DatabaseRow & {
  version: number;
  name: string;
  checksum: string;
};

const MODULE_MIGRATIONS: Record<ModuleId, readonly ModuleMigration[]> = {
  pantry: PANTRY_MIGRATIONS,
  planning: PLANNING_MIGRATIONS,
  budget: BUDGET_MIGRATIONS,
  vehicles: VEHICLES_MIGRATIONS,
  recipes: RECIPES_MIGRATIONS
};

let databasePoolOverride: DatabasePool | null = null;
let databasePoolOverrideOptions: Required<DatabaseTestOptions> = {
  advisoryLocks: false,
  schemaValidation: false
};
let databasePoolSingleton: DatabasePool | null = null;
let coreDatabaseReadyPromise: Promise<void> | null = null;
const moduleDatabaseReadyPromises = new Map<ModuleId, Promise<void>>();

function databaseSslConfig(mode: string): PoolConfig["ssl"] {
  if (mode === "disable") {
    return false;
  }
  if (mode === "verify-full") {
    return {
      rejectUnauthorized: true
    };
  }

  throw new Error('MONURA_DB_SSLMODE must be either "disable" or "verify-full".');
}

function validateDatabaseDsn(dsn: string): void {
  let parsed: URL;
  try {
    parsed = new URL(dsn);
  } catch {
    throw new Error("MONURA_DB_DSN must be a valid PostgreSQL URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("MONURA_DB_DSN must use the postgres: or postgresql: scheme.");
  }

  const sslMode = parsed.searchParams.get("sslmode")?.trim().toLowerCase();
  if (sslMode && sslMode !== "disable" && sslMode !== "verify-full") {
    throw new Error('MONURA_DB_DSN sslmode must be either "disable" or "verify-full".');
  }

  const legacySsl = parsed.searchParams.get("ssl")?.trim().toLowerCase();
  if (legacySsl === "no-verify" || legacySsl === "0" || legacySsl === "false") {
    throw new Error(
      "MONURA_DB_DSN must use sslmode=disable for local connections or sslmode=verify-full."
    );
  }
}

export function buildDatabasePoolConfig(
  dsn = DB_DSN,
  sslMode = DB_SSLMODE
): PoolConfig {
  if (dsn) {
    validateDatabaseDsn(dsn);
    const dsnSslMode = new URL(dsn).searchParams.get("sslmode")?.trim().toLowerCase();

    return {
      connectionString: dsn,
      connectionTimeoutMillis: DB_CONNECT_TIMEOUT * 1000,
      ssl: dsnSslMode ? undefined : databaseSslConfig(sslMode)
    };
  }

  return {
    host: DB_HOST,
    port: DB_PORT,
    database: DB_NAME,
    user: DB_USER,
    password: DB_PASSWORD,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT * 1000,
    ssl: databaseSslConfig(sslMode)
  };
}

function createPool(): DatabasePool {
  return new Pool(buildDatabasePoolConfig());
}

export function getDatabasePool(): DatabasePool {
  assertOutsideHouseholdWork();
  if (databasePoolOverride) {
    return databasePoolOverride;
  }

  if (!databasePoolSingleton) {
    databasePoolSingleton = createPool();
  }

  return databasePoolSingleton;
}

export async function closeDatabasePool(): Promise<void> {
  assertOutsideHouseholdWork();
  if (databasePoolOverride) {
    return;
  }

  const pool = databasePoolSingleton;
  databasePoolSingleton = null;
  coreDatabaseReadyPromise = null;
  moduleDatabaseReadyPromises.clear();

  if (pool?.end) {
    await pool.end();
  }
}

export function setDatabasePoolForTesting(
  pool: DatabasePool | null,
  options: DatabaseTestOptions = {}
): void {
  databasePoolOverride = pool;
  databasePoolOverrideOptions = {
    advisoryLocks: Boolean(pool && options.advisoryLocks),
    schemaValidation: Boolean(pool && options.schemaValidation)
  };
  coreDatabaseReadyPromise = null;
  moduleDatabaseReadyPromises.clear();
}

function databaseSupportsAdvisoryLocks(): boolean {
  return databasePoolOverride
    ? databasePoolOverrideOptions.advisoryLocks
    : true;
}

function migrationVerificationOptions(): MigrationVerificationOptions {
  return {
    schemaValidation: databasePoolOverride
      ? databasePoolOverrideOptions.schemaValidation
      : true
  };
}

async function acquireMigrationLock(
  database: DatabaseExecutor,
  lockName: string
): Promise<void> {
  if (!databaseSupportsAdvisoryLocks()) {
    return;
  }

  await database.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lockName]);
}

export function resetModuleDatabaseReadinessForTesting(moduleId?: ModuleId): void {
  if (!databasePoolOverride) {
    throw new Error("Module database readiness can only be reset with a test pool installed.");
  }
  if (moduleId) {
    moduleDatabaseReadyPromises.delete(moduleId);
  } else {
    moduleDatabaseReadyPromises.clear();
  }
}

export function invalidateModuleDatabaseReadiness(moduleId: ModuleId): void {
  moduleDatabaseReadyPromises.delete(moduleId);
}

function validateMigrationChain(
  moduleId: ModuleId,
  migrations: readonly ModuleMigration[]
): void {
  const names = new Set<string>();

  migrations.forEach((migration, index) => {
    const expectedVersion = index + 1;
    if (migration.version !== expectedVersion) {
      throw new Error(
        `Migration chain for ${moduleId} must be contiguous from version 1; expected ${expectedVersion}, received ${migration.version}.`
      );
    }
    if (!migration.name || names.has(migration.name)) {
      throw new Error(`Migration names for ${moduleId} must be non-empty and unique.`);
    }
    if (!/^[a-f0-9]{64}$/.test(migration.checksum)) {
      throw new Error(`Migration ${moduleId}@${migration.version} has an invalid checksum.`);
    }
    if (migrationPayloadChecksum(migration.payload) !== migration.checksum) {
      throw new Error(
        `Migration ${moduleId}@${migration.version} checksum does not match its canonical payload.`
      );
    }
    names.add(migration.name);
  });
}

async function initializeCoreDatabase(): Promise<void> {
  const connection = await getDatabasePool().connect();
  let transactionStarted = false;

  try {
    await connection.query("BEGIN");
    transactionStarted = true;
    await acquireMigrationLock(connection, "monura:core-migrations");
    await connection.query(`
      CREATE TABLE IF NOT EXISTS monura_module_migrations (
        module_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        checksum CHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        duration_ms INTEGER NOT NULL DEFAULT 0,
        app_revision TEXT,
        PRIMARY KEY (module_id, version),
        UNIQUE (module_id, name)
      )
    `);
    await applyCoreMigrations(connection, migrationVerificationOptions());
    await connection.query("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.query("ROLLBACK");
      } catch {
        // Preserve the initialization failure as the actionable error.
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}

export async function ensureCoreDatabase(): Promise<void> {
  assertOutsideHouseholdWork();
  if (!coreDatabaseReadyPromise) {
    coreDatabaseReadyPromise = initializeCoreDatabase().catch((error) => {
      coreDatabaseReadyPromise = null;
      throw error;
    });
  }

  return coreDatabaseReadyPromise;
}

function validateAppliedMigrations(
  moduleId: ModuleId,
  migrations: readonly ModuleMigration[],
  applied: AppliedModuleMigration[]
): void {
  for (const [index, row] of applied.entries()) {
    const version = Number(row.version);
    const expectedVersion = index + 1;
    const migration = migrations[version - 1];

    if (version !== expectedVersion || !migration) {
      throw new Error(
        `Database migration history for ${moduleId} contains unknown version ${version}; this application cannot safely continue.`
      );
    }
    if (String(row.name) !== migration.name || String(row.checksum).trim() !== migration.checksum) {
      throw new Error(
        `Database migration ${moduleId}@${version} differs from the immutable application migration.`
      );
    }
  }
}

async function readAppliedMigrations(moduleId: ModuleId, database: DatabaseExecutor = getDatabasePool()): Promise<AppliedModuleMigration[]> {
  const result = await database.query<AppliedModuleMigration>(
    `SELECT version, name, checksum
     FROM monura_module_migrations
     WHERE module_id = $1
     ORDER BY version ASC`,
    [moduleId]
  );
  return result.rows;
}

async function applyModuleMigration(
  moduleId: ModuleId,
  migration: ModuleMigration
): Promise<void> {
  const connection = await getDatabasePool().connect();
  let transactionStarted = false;

  try {
    await connection.query("BEGIN");
    transactionStarted = true;

    await acquireMigrationLock(
      connection,
      `monura:module-migrations:${moduleId}`
    );
    if (moduleId === "planning") await assertLegacyPlanningRuntime(connection);

    const existing = await connection.query<AppliedModuleMigration>(
      `SELECT version, name, checksum
       FROM monura_module_migrations
       WHERE module_id = $1 AND version = $2`,
      [moduleId, migration.version]
    );
    const existingRow = existing.rows[0];
    if (existingRow) {
      if (
        String(existingRow.name) !== migration.name ||
        String(existingRow.checksum).trim() !== migration.checksum
      ) {
        throw new Error(
          `Database migration ${moduleId}@${migration.version} differs from the immutable application migration.`
        );
      }
      // Another initializer may already have applied a superseding migration.
      // Validate the immutable history, then verify its current schema contract.
      const current = (await connection.query<AppliedModuleMigration>(
        "SELECT version, name, checksum FROM monura_module_migrations WHERE module_id = $1 ORDER BY version ASC", [moduleId]
      )).rows;
      validateAppliedMigrations(moduleId, MODULE_MIGRATIONS[moduleId], current);
      await MODULE_MIGRATIONS[moduleId][current.length - 1]?.verify?.(connection, migrationVerificationOptions());
      await connection.query("COMMIT");
      transactionStarted = false;
      return;
    }

    const startedAt = Date.now();
    await migration.up(connection);
    await migration.verify?.(connection, migrationVerificationOptions());
    const durationMs = Math.max(0, Date.now() - startedAt);

    await connection.query(
      `INSERT INTO monura_module_migrations
         (module_id, version, name, checksum, duration_ms, app_revision)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        moduleId,
        migration.version,
        migration.name,
        migration.checksum,
        durationMs,
        process.env.MONURA_APP_REVISION || process.env.GITHUB_SHA || null
      ]
    );

    await connection.query("COMMIT");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.query("ROLLBACK");
      } catch {
        // Preserve the migration failure as the actionable error.
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function initializeModuleDatabase(moduleId: ModuleId): Promise<void> {
  await ensureCoreDatabase();
  if (moduleId === "planning" || moduleId === "recipes") return initializeRecipeOwner(moduleId);
  const migrations = MODULE_MIGRATIONS[moduleId];
  validateMigrationChain(moduleId, migrations);

  const applied = await executeTransaction(async connection => {
    // Read the ledger and verify its schema under the same lock as migration
    // writers; another initializer must not change the contract between them.
    await acquireMigrationLock(connection, `monura:module-migrations:${moduleId}`);
    const current = await readAppliedMigrations(moduleId, connection);
    validateAppliedMigrations(moduleId, migrations, current);
    // Earlier contracts describe earlier schemas. Validate all immutable ledger
    // rows, then verify the last applied contract against the current schema.
    await migrations[current.length - 1]?.verify?.(connection, migrationVerificationOptions());
    return current;
  });

  for (const migration of migrations.slice(applied.length)) {
    await applyModuleMigration(moduleId, migration);
  }

  const completed = await readAppliedMigrations(moduleId);
  validateAppliedMigrations(moduleId, migrations, completed);
  if (completed.length !== migrations.length) {
    throw new Error(`Module ${moduleId} did not reach its expected migration version.`);
  }
}

async function initializeRecipeOwner(moduleId: "planning" | "recipes"): Promise<void> {
  await withCoreAdministrationTransaction(async connection => {
    // The same deterministic order as offline ownership/lifecycle maintenance.
    await acquireMigrationLock(connection, "monura:module-migrations:planning");
    await acquireMigrationLock(connection, "monura:module-migrations:recipes");
    const journal = await readRecipesHandoverState(connection);
    if (journal.prepared && !journal.completed) await assertLegacyPlanningRuntime(connection);
    if (moduleId === "recipes") await assertRecipesInitializationAllowed(connection);
    const current = await readAppliedMigrations(moduleId, connection);
    const names = moduleId === "planning" ? PLANNING_OWNED_TABLES : RECIPES_TABLES;
    const tables = (await connection.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])", [names])).rows;
    const legacy = moduleId === "planning" && !journal.prepared &&
      (current.length ? Number(current.at(-1)!.version) < 7 : tables.length > 0);
    const migrations = moduleId === "recipes" ? RECIPES_MIGRATIONS : legacy ? PLANNING_MIGRATIONS : PLANNING_RUNTIME_MIGRATIONS;
    if (journal.completed && moduleId === "planning" && current.length && current.length < 7) throw new Error("Completed handover has incomplete Planning history; restore/recover it.");
    if (moduleId === "recipes" && !current.length && tables.length) throw new Error("Untracked Recipes tables require explicit recovery.");
    validateMigrationChain(moduleId, migrations);
    validateAppliedMigrations(moduleId, migrations, current);
    await migrations[current.length - 1]?.verify?.(connection, migrationVerificationOptions());
    // Fresh Planning/reinstall replays all immutable intermediates and retirement
    // in ONE transaction. A crash cannot publish a misleading legacy v1–v6 head.
    for (const migration of migrations.slice(current.length)) {
      const startedAt = Date.now();
      await migration.up(connection);
      await migration.verify?.(connection, migrationVerificationOptions());
      await connection.query(`INSERT INTO monura_module_migrations
        (module_id,version,name,checksum,duration_ms,app_revision) VALUES ($1,$2,$3,$4,$5,$6)`,
      [moduleId,migration.version,migration.name,migration.checksum,Math.max(0,Date.now()-startedAt),process.env.MONURA_APP_REVISION || process.env.GITHUB_SHA || null]);
    }
  });
}

export async function ensureModuleDatabase(
  moduleId: ModuleId,
  enabledModuleIds = getEnabledModuleIds()
): Promise<void> {
  if (!enabledModuleIds.includes(moduleId) || !isModuleRuntimeReady(moduleId)) {
    throw new ModuleUnavailableError();
  }

  let readiness = moduleDatabaseReadyPromises.get(moduleId);
  if (!readiness) {
    readiness = initializeModuleDatabase(moduleId).catch((error) => {
      moduleDatabaseReadyPromises.delete(moduleId);
      throw error;
    });
    moduleDatabaseReadyPromises.set(moduleId, readiness);
  }

  return readiness;
}

export async function ensureDatabase(
  enabledModuleIds = getEnabledModuleIds()
): Promise<void> {
  await ensureCoreDatabase();
  for (const moduleId of enabledModuleIds) {
    if (isModuleRuntimeReady(moduleId)) await ensureModuleDatabase(moduleId, enabledModuleIds);
  }
}

async function executeTransaction<T>(
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  const connection = await getDatabasePool().connect();
  let discardConnection = false;
  try {
    await connection.query("BEGIN");
    const result = await callback(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    try { await connection.query("ROLLBACK"); }
    catch { discardConnection = true; }
    throw error;
  } finally {
    connection.release(discardConnection);
  }
}

// Every Core authorization mutation (including operator recovery) shares this
// lock, so concurrent demotions cannot each remove the other last administrator.
export async function withCoreAdministrationTransaction<T>(
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  await ensureCoreDatabase();
  return executeTransaction(async connection => {
    await acquireMigrationLock(connection, "monura:core-administration");
    return callback(connection);
  });
}

export async function withTransaction<T>(
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  await ensureDatabase();
  return executeTransaction(callback);
}

export async function withModuleTransaction<T>(
  moduleId: ModuleId,
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  await ensureModuleDatabase(moduleId);
  return executeTransaction(callback);
}

export async function withModuleMaintenanceTransaction<T>(
  moduleId: ModuleId,
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  await ensureCoreDatabase();
  return executeTransaction(async (connection) => {
    await acquireMigrationLock(
      connection,
      `monura:module-migrations:${moduleId}`
    );
    return callback(connection);
  });
}

export async function withRecipesMaintenanceTransaction<T>(work: (database: DatabaseExecutor) => Promise<T>): Promise<T> {
  return withCoreAdministrationTransaction(async connection => {
    await acquireMigrationLock(connection, "monura:module-migrations:planning");
    await acquireMigrationLock(connection, "monura:module-migrations:recipes");
    await connection.query("SET LOCAL lock_timeout = '5s'");
    await connection.query("SET LOCAL row_security = off");
    await connection.query("LOCK TABLE monura_household_audit IN ACCESS EXCLUSIVE MODE");
    return work(connection);
  });
}

export async function queryDatabase<T extends DatabaseRow = DatabaseRow>(
  text: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  await ensureDatabase();
  return getDatabasePool().query<T>(text, params);
}

export async function queryModuleDatabase<T extends DatabaseRow = DatabaseRow>(
  moduleId: ModuleId,
  text: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  await ensureModuleDatabase(moduleId);
  return getDatabasePool().query<T>(text, params);
}
