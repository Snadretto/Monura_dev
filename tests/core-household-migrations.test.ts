import { randomUUID } from "node:crypto";
import { coreMemoryDatabase } from "./helpers/core-memory-database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CORE_MIGRATIONS, CORE_OWNED_TABLES } from "@/lib/server/core/migrations";
import { ensureCoreDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { getModuleOwnedTables } from "@/lib/server/module-data";
import { MODULE_IDS } from "@/lib/modules";

describe("Core household foundation migrations", () => {
  let pool: DatabasePool;

  beforeEach(async () => {
    // pg-mem otherwise rejects a repeated CREATE TABLE IF NOT EXISTS because
    // its AST coverage checker sees the skipped constraints as unconsumed.
    // SQL constraints remain active; actual DDL/restarts are also tested on PG.
    const adapter = coreMemoryDatabase().adapters.createPg();
    pool = new adapter.Pool() as DatabasePool;
    setDatabasePoolForTesting(pool);
    await ensureCoreDatabase();
  });

  afterEach(async () => {
    setDatabasePoolForTesting(null);
    await pool?.end?.();
  });

  it("creates only Core-owned tables and never seeds households, identities or administrators", async () => {
    const result = await pool.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name");
    expect(result.rows.map(row => row.table_name)).toEqual([...CORE_OWNED_TABLES]);
    for (const table of CORE_OWNED_TABLES.filter(table => !table.endsWith("migrations"))) {
      expect((await pool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    }
    expect((await pool.query("SELECT * FROM monura_module_migrations")).rows).toEqual([]);
    const moduleTables = MODULE_IDS.flatMap(id => getModuleOwnedTables(id));
    expect(moduleTables.some(table => (CORE_OWNED_TABLES as readonly string[]).includes(table))).toBe(false);
  });

  it("retains identities and multiple memberships across idempotent restarts", async () => {
    const identity = randomUUID(), a = randomUUID(), b = randomUUID();
    await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $2, $3)", [identity, "https://issuer.example.test", "subject-a"]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'A'), ($2, 'B')", [a, b]);
    await pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $3), ($2, $3)", [a, b, identity]);
    setDatabasePoolForTesting(pool);
    await ensureCoreDatabase();
    await ensureCoreDatabase();
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rows).toHaveLength(2);
    expect((await pool.query("SELECT is_instance_admin FROM monura_identities")).rows).toEqual([{ is_instance_admin: false }]);
    expect((await pool.query("SELECT version, name FROM monura_core_migrations")).rows).toEqual(CORE_MIGRATIONS.map(({ version, name }) => ({ version, name })));
    await expect(pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $2)", [a, identity])).rejects.toThrow();
  });

  it("uses issuer and subject together and rejects duplicate identities", async () => {
    await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, 'issuer-a', 'same-subject'), ($2, 'issuer-b', 'same-subject')", [randomUUID(), randomUUID()]);
    await expect(pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, 'issuer-a', 'same-subject')", [randomUUID()])).rejects.toThrow();
    await expect(pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, 'issuer-a', '')", [randomUUID()])).rejects.toThrow();
    expect((await pool.query("SELECT id FROM monura_identities")).rows).toHaveLength(2);
  });

  it("supports independent module selections and prevents invalid IDs or parents", async () => {
    const a = randomUUID(), b = randomUUID();
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'A'), ($2, 'B')", [a, b]);
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning'), ($2, 'budget')", [a, b]);
    await expect(pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [a])).rejects.toThrow();
    await expect(pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'unknown')", [a])).rejects.toThrow();
    await expect(pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [randomUUID()])).rejects.toThrow();
    await pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1", [a]);
    expect((await pool.query("SELECT module_id, is_enabled FROM monura_household_modules WHERE household_id = $1", [b])).rows).toEqual([{ module_id: "budget", is_enabled: true }]);
    await expect(pool.query("DELETE FROM monura_households WHERE id = $1", [a])).rejects.toThrow();
  });

  it("requires an explicit, unique legacy-household anchor and preserves its household", async () => {
    const household = randomUUID();
    expect((await pool.query("SELECT * FROM monura_legacy_household")).rows).toEqual([]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Existing household')", [household]);
    await pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [household]);
    await expect(pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (2, $1)", [household])).rejects.toThrow();
    await expect(pool.query("DELETE FROM monura_households WHERE id = $1", [household])).rejects.toThrow();
  });

  it("detects changed canonical payloads before recording or accepting migrations", async () => {
    const migration = CORE_MIGRATIONS[0], original = migration.payload;
    try {
      migration.payload += "changed";
      setDatabasePoolForTesting(pool);
      await expect(ensureCoreDatabase()).rejects.toThrow("checksum does not match");
    } finally {
      migration.payload = original;
    }
  });

  it("rejects an altered migration ledger", async () => {
    await pool.query("UPDATE monura_core_migrations SET checksum = $1", ["0".repeat(64)]);
    setDatabasePoolForTesting(pool);
    await expect(ensureCoreDatabase()).rejects.toThrow("immutable application migration");
  });

  it("rejects unknown future migrations", async () => {
    await pool.query("INSERT INTO monura_core_migrations (version, name, checksum) VALUES ($1, 'future', $2)", [CORE_MIGRATIONS.length + 1, "f".repeat(64)]);
    setDatabasePoolForTesting(pool);
    await expect(ensureCoreDatabase()).rejects.toThrow(`unknown version ${CORE_MIGRATIONS.length + 1}`);
  });

  it("detects missing schema columns even when the migration is already recorded", async () => {
    await pool.query("ALTER TABLE monura_identities DROP COLUMN is_instance_admin");
    setDatabasePoolForTesting(pool);
    await expect(ensureCoreDatabase()).rejects.toThrow("Schema drift detected");
  });
});
