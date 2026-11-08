import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CORE_MIGRATIONS, CORE_OWNED_TABLES } from "@/lib/server/core/migrations";
import { ensureCoreDatabase, ensureDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";

const postgresUrl = process.env.MONURA_TEST_DATABASE_URL;
const describeWithPostgres = postgresUrl ? describe.sequential : describe.skip;
const testOptions = { advisoryLocks: true, schemaValidation: true } as const;
const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

describeWithPostgres("PostgreSQL Core household foundation", () => {
  const schema = `monura_core_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  let admin: Pool;
  let pool: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString: postgresUrl, ssl: false, max: 2 });
    pool = new Pool({ connectionString: postgresUrl, ssl: false, max: 4, options: `-c search_path=${schema}` });
  });

  beforeEach(async () => {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    expect((await pool.query("SELECT current_schema() AS name")).rows[0]?.name).toBe(schema);
  });

  afterAll(async () => {
    setDatabasePoolForTesting(null);
    if (originalEnabledModules === undefined) delete process.env.MONURA_ENABLED_MODULES;
    else process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  async function tableNames(): Promise<string[]> {
    const result = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name", [schema]
    );
    return result.rows.map(row => row.table_name);
  }

  it("creates and verifies the exact Core schema without automatic data or access grants", async () => {
    await ensureCoreDatabase();
    expect(await tableNames()).toEqual([...CORE_OWNED_TABLES]);
    expect((await pool.query("SELECT version, name FROM monura_core_migrations ORDER BY version")).rows).toEqual(CORE_MIGRATIONS.map(({ version, name }) => ({ version, name })));
    for (const table of CORE_OWNED_TABLES.filter(table => !table.endsWith("migrations"))) {
      expect((await pool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    }
  });

  it("preserves identities, module selections and memberships through repeated startup", async () => {
    await ensureCoreDatabase();
    const identity = randomUUID(), a = randomUUID(), b = randomUUID();
    await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, 'https://issuer.example.test', 'subject-a')", [identity]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'A'), ($2, 'B')", [a, b]);
    await pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $3), ($2, $3)", [a, b, identity]);
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning'), ($2, 'budget')", [a, b]);
    await pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [a]);
    for (let attempt = 0; attempt < 2; attempt++) {
      setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
      await ensureCoreDatabase();
    }
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(2);
    expect((await pool.query("SELECT is_instance_admin FROM monura_identities")).rows).toEqual([{ is_instance_admin: false }]);
    expect((await pool.query("SELECT * FROM monura_core_migrations")).rowCount).toBe(CORE_MIGRATIONS.length);
    expect((await pool.query("SELECT household_id FROM monura_legacy_household")).rows).toEqual([{ household_id: a }]);
    await expect(pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, 'https://issuer.example.test', 'subject-a')", [randomUUID()])).rejects.toMatchObject({ code: "23505" });
    await expect(pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $2)", [a, identity])).rejects.toMatchObject({ code: "23505" });
    await expect(pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'invalid')", [a])).rejects.toMatchObject({ code: "23514" });
    await expect(pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [randomUUID()])).rejects.toMatchObject({ code: "23503" });
    await expect(pool.query("DELETE FROM monura_households WHERE id = $1", [a])).rejects.toMatchObject({ code: "23503" });
  });

  it("upgrades a populated published Core v1 without changing old rows or granting Recipes", async () => {
    await pool.query("CREATE TABLE monura_core_migrations(version integer PRIMARY KEY,name text NOT NULL,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())");
    await CORE_MIGRATIONS[0].up(pool);
    await pool.query("INSERT INTO monura_core_migrations(version,name,checksum,applied_at) VALUES($1,$2,$3,'2026-10-11T12:00:00Z')", [CORE_MIGRATIONS[0].version, CORE_MIGRATIONS[0].name, CORE_MIGRATIONS[0].checksum]);
    const identity = randomUUID(), household = randomUUID();
    await pool.query("INSERT INTO monura_identities(id,issuer,subject) VALUES($1,'https://issuer.example.invalid','synthetic-v1')", [identity]);
    await pool.query("INSERT INTO monura_households(id,name) VALUES($1,'Retained v1')", [household]);
    await pool.query("INSERT INTO monura_household_memberships(household_id,identity_id) VALUES($1,$2)", [household, identity]);
    await pool.query("INSERT INTO monura_household_modules(household_id,module_id) VALUES($1,'planning')", [household]);
    const tables = ["monura_identities", "monura_households", "monura_household_memberships", "monura_household_modules", "monura_household_audit"];
    const before = await Promise.all(tables.map(table => pool.query(`SELECT * FROM ${table}`)));
    const ledger = (await pool.query("SELECT * FROM monura_core_migrations WHERE version=1")).rows;
    await ensureCoreDatabase();
    for (const [index, table] of tables.entries()) expect((await pool.query(`SELECT * FROM ${table}`)).rows).toEqual(before[index].rows);
    expect((await pool.query("SELECT * FROM monura_core_migrations WHERE version=1")).rows).toEqual(ledger);
    expect((await pool.query("SELECT version FROM monura_core_migrations ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }]);
    await pool.query("INSERT INTO monura_household_modules(household_id,module_id) VALUES($1,'recipes')", [household]);
    await expect(pool.query("INSERT INTO monura_household_modules(household_id,module_id) VALUES($1,'core')", [household])).rejects.toMatchObject({ code: "23514" });
  });

  it.each([
    "ALTER TABLE monura_household_modules DROP CONSTRAINT monura_household_modules_module_id_check",
    "ALTER TABLE monura_identities DROP CONSTRAINT monura_identities_issuer_check",
    "ALTER TABLE monura_legacy_household DROP CONSTRAINT monura_legacy_household_singleton_id_check"
  ])("retains all Core check verification after registration: %s", async drift => {
    await ensureCoreDatabase(); await pool.query(drift);
    setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    await expect(ensureCoreDatabase()).rejects.toThrow("Schema drift detected");
  });

  it("rolls back the complete bootstrap if schema verification fails", async () => {
    // Deliberately incompatible pre-existing object only in this disposable schema.
    await pool.query("CREATE TABLE monura_identities (id UUID PRIMARY KEY, issuer TEXT, subject TEXT)");
    await expect(ensureCoreDatabase()).rejects.toThrow("Schema drift detected");
    expect(await tableNames()).toEqual(["monura_identities"]);
    // All newly created tables and the migration ledger must have rolled back.
    expect((await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname = $1", [schema])).rows.map(row => row.indexname)).toEqual(["monura_identities_pkey"]);
  });

  it("rejects altered/future ledger entries without changing preserved data", async () => {
    await ensureCoreDatabase();
    const household = randomUUID();
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Preserve')", [household]);
    await pool.query("UPDATE monura_core_migrations SET checksum = $1", ["0".repeat(64)]);
    setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    await expect(ensureCoreDatabase()).rejects.toThrow("immutable application migration");
    for (const migration of CORE_MIGRATIONS) await pool.query("UPDATE monura_core_migrations SET checksum = $1 WHERE version=$2", [migration.checksum, migration.version]);
    await pool.query("INSERT INTO monura_core_migrations (version, name, checksum) VALUES ($1, 'future', $2)", [CORE_MIGRATIONS.length + 1, "f".repeat(64)]);
    setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    await expect(ensureCoreDatabase()).rejects.toThrow(`unknown version ${CORE_MIGRATIONS.length + 1}`);
    expect((await pool.query("SELECT name FROM monura_households WHERE id = $1", [household])).rows).toEqual([{ name: "Preserve" }]);
  });

  it("serializes independent startup runners using the Core transaction lock", async () => {
    const first = await import("@/lib/server/db");
    vi.resetModules();
    const second = await import("@/lib/server/db");
    first.setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    second.setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    try {
      await Promise.all([first.ensureCoreDatabase(), second.ensureCoreDatabase()]);
      expect(await tableNames()).toEqual([...CORE_OWNED_TABLES]);
      expect((await pool.query("SELECT version FROM monura_core_migrations ORDER BY version")).rows).toEqual(CORE_MIGRATIONS.map(({ version }) => ({ version })));
    } finally {
      first.setDatabasePoolForTesting(null);
      second.setDatabasePoolForTesting(null);
    }
  });

  it("rejects schema drift on an already recorded Core migration", async () => {
    await ensureCoreDatabase();
    await pool.query("ALTER TABLE monura_household_memberships DROP CONSTRAINT monura_household_memberships_identity_id_fkey");
    setDatabasePoolForTesting(pool as unknown as DatabasePool, testOptions);
    await expect(ensureCoreDatabase()).rejects.toThrow("Schema drift detected");
  });

  it("preserves Core data when a disabled module is purged", async () => {
    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    await ensureDatabase();
    const household = randomUUID();
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Keep household')", [household]);
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [household]);
    process.env.MONURA_ENABLED_MODULES = "budget";
    const plan = await planModuleDataPurge("planning");
    await purgeModuleData("planning", plan.planHash);
    for (const table of CORE_OWNED_TABLES) expect(await tableNames()).toContain(table);
    expect(await tableNames()).not.toContain("shopping_lists");
    expect((await pool.query("SELECT name FROM monura_households")).rows).toEqual([{ name: "Keep household" }]);
    expect((await pool.query("SELECT module_id FROM monura_household_modules")).rows).toEqual([{ module_id: "planning" }]);
  });
});
