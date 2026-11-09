import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MODULE_IDS, isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import { CORE_OWNED_TABLES } from "@/lib/server/core/migrations";
import {
  ensureCoreDatabase,
  ensureDatabase,
  type DatabasePool,
  setDatabasePoolForTesting
} from "@/lib/server/db";
import {
  getModuleOwnedTables,
  planModuleDataPurge,
  purgeModuleData
} from "@/lib/server/module-data";
import { BUDGET_MIGRATIONS } from "@/lib/server/modules/budget/migrations";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";

const postgresUrl = process.env.MONURA_TEST_DATABASE_URL;
const describeWithPostgres = postgresUrl ? describe.sequential : describe.skip;
const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;
const postgresTestPoolOptions = {
  advisoryLocks: true,
  schemaValidation: true
} as const;

describeWithPostgres("PostgreSQL module migration integration", () => {
  const testSchema = `monura_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  let adminPool: Pool;
  let pool: Pool;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: postgresUrl, ssl: false, max: 2 });
    await adminPool.query(`CREATE SCHEMA ${testSchema}`);
    pool = new Pool({
      connectionString: postgresUrl,
      ssl: false,
      max: 8,
      options: `-c search_path=${testSchema}`
    });
    const currentSchema = await pool.query<{ current_schema: string }>(
      "SELECT current_schema() AS current_schema"
    );
    expect(currentSchema.rows[0]?.current_schema).toBe(testSchema);
  });

  afterAll(async () => {
    setDatabasePoolForTesting(null);
    if (originalEnabledModules === undefined) {
      delete process.env.MONURA_ENABLED_MODULES;
    } else {
      process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
    }
    await pool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS ${testSchema} CASCADE`);
    await adminPool.end();
  });

  async function resetDatabase(): Promise<DatabasePool> {
    setDatabasePoolForTesting(null);
    await adminPool.query(`DROP SCHEMA IF EXISTS ${testSchema} CASCADE`);
    await adminPool.query(`CREATE SCHEMA ${testSchema}`);
    const database = pool as unknown as DatabasePool;
    setDatabasePoolForTesting(database, postgresTestPoolOptions);
    return database;
  }

  const legacyHousehold = randomUUID();
  async function confirmLegacyHousehold() {
    await ensureCoreDatabase();
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Confirmed legacy household') ON CONFLICT DO NOTHING", [legacyHousehold]);
    await pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [legacyHousehold]);
  }

  async function tableNames(): Promise<string[]> {
    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = $1
       ORDER BY table_name ASC`,
      [testSchema]
    );
    return result.rows.map((row) => row.table_name);
  }

  it("creates only runtime-ready schemas for all 31 configured module combinations", async () => {
    const combinations: ModuleId[][] = Array.from(
      { length: 2 ** MODULE_IDS.length - 1 },
      (_, maskIndex) => MODULE_IDS.filter((_, index) => ((maskIndex + 1) & (1 << index)) !== 0)
    );

    for (const enabledModuleIds of combinations) {
      await resetDatabase();
      process.env.MONURA_ENABLED_MODULES = enabledModuleIds.join(",");
      await ensureDatabase();
      await ensureDatabase();

      expect(await tableNames()).toEqual(
        [
          ...CORE_OWNED_TABLES,
          ...enabledModuleIds.filter(isModuleRuntimeReady).flatMap((moduleId) => getModuleOwnedTables(moduleId))
        ].sort()
      );
    }
  // All 31 explicit configurations; pending Recipes creates no runtime schema.
  // Allow for slower local Docker disks without weakening individual assertions.
  }, 120_000);

  it("adopts an unledgered legacy schema without changing module data", async () => {
    const database = await resetDatabase();
    for (const migration of PANTRY_MIGRATIONS.slice(0, 2)) await migration.up(database);
    for (const migration of PLANNING_MIGRATIONS.slice(0, 1)) await migration.up(database);
    for (const migration of BUDGET_MIGRATIONS.slice(0, 3)) await migration.up(database);

    const now = "2026-07-15T12:00:00Z";
    await pool.query(
      `INSERT INTO shopping_lists (name, notes, created_at, updated_at)
       VALUES ('Legacy planning data', 'preserve', $1, $1)`,
      [now]
    );
    await pool.query(
      `INSERT INTO budget_categories
         (name, parent_id, kind, budget_amount_rappen, budget_frequency,
          monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
       VALUES ('Legacy user budget', NULL, 'expense', 0, 'monthly', 0, 0, TRUE, 0, $1, $1)`,
      [now]
    );
    await pool.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('seed_version', '1', $1, $1)`,
      [now]
    );

    await confirmLegacyHousehold();
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    await ensureDatabase();
    expect((await pool.query("SELECT name, notes, household_id FROM shopping_lists")).rows).toEqual([
      expect.objectContaining({ name: "Legacy planning data", notes: "preserve", household_id: legacyHousehold })
    ]);
    expect(
      (await pool.query("SELECT module_id FROM monura_module_migrations ORDER BY module_id")).rows
    ).toEqual([
      { module_id: "pantry" },
      { module_id: "pantry" },
      { module_id: "pantry" },
      { module_id: "pantry" },
      { module_id: "planning" },
      { module_id: "planning" },
      { module_id: "planning" },
      { module_id: "planning" },
      { module_id: "planning" },
      { module_id: "planning" }
    ]);

    process.env.MONURA_ENABLED_MODULES = "pantry,planning,budget";
    await ensureDatabase();
    expect((await pool.query("SELECT name FROM budget_categories")).rows).toEqual([
      expect.objectContaining({ name: "Legacy user budget" })
    ]);
    expect(
      (await pool.query("SELECT value FROM budget_settings WHERE key = 'budget_reset_version'")).rows
    ).toEqual([{ value: "1" }]);
  });

  it("keeps an old disabled Pantry schema untouched until re-enable applies pending migrations", async () => {
    const database = await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning";
    await ensureDatabase();

    await PANTRY_MIGRATIONS[0].up(database);
    await database.query(
      `INSERT INTO monura_module_migrations
         (module_id, version, name, checksum, duration_ms)
       VALUES ('pantry', $1, $2, $3, 0)`,
      [
        PANTRY_MIGRATIONS[0].version,
        PANTRY_MIGRATIONS[0].name,
        PANTRY_MIGRATIONS[0].checksum
      ]
    );
    await database.query(
      `INSERT INTO items
         (name, category, storage_zone, quantity, unit, minimum_quantity,
          best_before, notes, created_at, updated_at)
       VALUES
         ('Preserved rice', 'Pantry', 'Old shelf', 2, 'pcs', 1,
          NULL, 'Created before Pantry v2', $1, $1)`,
      ["2026-07-15T12:00:00Z"]
    );

    await ensureDatabase();
    const disabledLedger = await database.query<{ version: number }>(
      `SELECT version
       FROM monura_module_migrations
       WHERE module_id = 'pantry'
       ORDER BY version`
    );
    expect(disabledLedger.rows).toEqual([{ version: 1 }]);
    const columnsWhileDisabled = await database.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'items'
       ORDER BY ordinal_position`,
      [testSchema]
    );
    expect(columnsWhileDisabled.rows.map((row) => row.column_name)).not.toContain(
      "standard_item_id"
    );

    await confirmLegacyHousehold();
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    await ensureDatabase();

    const enabledLedger = await database.query<{ version: number }>(
      `SELECT version
       FROM monura_module_migrations
       WHERE module_id = 'pantry'
       ORDER BY version`
    );
    expect(enabledLedger.rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }]);
    const migratedColumns = await database.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'items'
       ORDER BY ordinal_position`,
      [testSchema]
    );
    expect(migratedColumns.rows.map((row) => row.column_name)).toContain(
      "standard_item_id"
    );
    const preservedItems = await database.query<{
      name: string;
      notes: string;
      standard_item_id: number | null;
    }>(
      `SELECT name, notes, standard_item_id
       FROM items`
    );
    expect(preservedItems.rows).toEqual([
      {
        name: "Preserved rice",
        notes: "Created before Pantry v2",
        standard_item_id: null
      }
    ]);
  });

  it("does not ledger an incompatible unversioned legacy schema", async () => {
    const database = await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning";
    await database.query(
      `CREATE TABLE shopping_lists (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    );
    await database.query(
      `CREATE TABLE shopping_list_items (
        id SERIAL PRIMARY KEY,
        shopping_list_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        amount TEXT NOT NULL DEFAULT '',
        unit TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        is_checked BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    );

    await expect(ensureDatabase()).rejects.toThrow(
      "Schema drift detected for migration planning@1"
    );

    const ledger = await pool.query<{ total: string }>(
      "SELECT COUNT(*) AS total FROM monura_module_migrations WHERE module_id = 'planning'"
    );
    expect(Number(ledger.rows[0]?.total)).toBe(0);
    expect(await tableNames()).toEqual([
      ...CORE_OWNED_TABLES,
      "shopping_list_items",
      "shopping_lists"
    ]);
  });

  it("does not ledger a legacy schema with an unknown required column", async () => {
    const database = await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning";
    await PLANNING_MIGRATIONS[0].up(database);
    await database.query(
      "ALTER TABLE shopping_lists ADD COLUMN tenant_id TEXT NOT NULL"
    );

    await expect(ensureDatabase()).rejects.toThrow(
      "table shopping_lists has unexpected columns"
    );
    const ledger = await pool.query<{ total: string }>(
      "SELECT COUNT(*) AS total FROM monura_module_migrations WHERE module_id = 'planning'"
    );
    expect(Number(ledger.rows[0]?.total)).toBe(0);
  });

  it("does not ledger a legacy schema with an incompatible required default", async () => {
    const database = await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning";
    await PLANNING_MIGRATIONS[0].up(database);
    await database.query(
      "ALTER TABLE shopping_list_items ALTER COLUMN is_checked SET DEFAULT TRUE"
    );

    await expect(ensureDatabase()).rejects.toThrow(
      "table shopping_list_items defaults differ"
    );
    const ledger = await pool.query<{ total: string }>(
      "SELECT COUNT(*) AS total FROM monura_module_migrations WHERE module_id = 'planning'"
    );
    expect(Number(ledger.rows[0]?.total)).toBe(0);
  });

  it("purges only an explicitly planned disabled module and can reinstall it", async () => {
    await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    await ensureDatabase();
    await confirmLegacyHousehold();
    await pool.query(
      `INSERT INTO shopping_lists (name, notes, created_at, updated_at, household_id)
       VALUES ('Disposable planning data', '', '2026-07-15T12:00:00Z', '2026-07-15T12:00:00Z', $1)`, [legacyHousehold]
    );

    process.env.MONURA_ENABLED_MODULES = "budget";
    const plan = await planModuleDataPurge("planning");
    await purgeModuleData("planning", plan.planHash);
    expect(await tableNames()).not.toContain("shopping_lists");
    expect(await tableNames()).toContain("budget_transactions");

    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    await ensureDatabase();
    expect((await pool.query("SELECT name, notes, household_id FROM shopping_lists")).rows).toEqual([]);
    expect(await tableNames()).toContain("shopping_lists");
  });

  it("serializes concurrent migration runners with PostgreSQL advisory locks", async () => {
    const database = await resetDatabase();
    process.env.MONURA_ENABLED_MODULES = "planning";

    vi.resetModules();
    const firstRunner = await import("@/lib/server/db");
    vi.resetModules();
    const secondRunner = await import("@/lib/server/db");

    firstRunner.setDatabasePoolForTesting(database, postgresTestPoolOptions);
    secondRunner.setDatabasePoolForTesting(database, postgresTestPoolOptions);
    try {
      await Promise.all([
        firstRunner.ensureDatabase(["planning"]),
        secondRunner.ensureDatabase(["planning"])
      ]);
    } finally {
      firstRunner.setDatabasePoolForTesting(null);
      secondRunner.setDatabasePoolForTesting(null);
    }

    const ledger = await pool.query<{ module_id: string; version: number }>(
      `SELECT module_id, version
       FROM monura_module_migrations
       ORDER BY module_id, version`
    );
    expect(ledger.rows).toEqual([{ module_id: "planning", version: 1 }, { module_id: "planning", version: 2 }, { module_id: "planning", version: 3 }, { module_id: "planning", version: 4 }, { module_id: "planning", version: 5 }, { module_id: "planning", version: 6 }]);
    expect(await tableNames()).toEqual([
      ...CORE_OWNED_TABLES,
      ...getModuleOwnedTables("planning")
    ].sort());
  });
});
