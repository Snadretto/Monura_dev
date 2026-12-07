import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import * as pantry from "@/lib/server/modules/pantry/service";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describePg("stable Pantry references: upgrade and schema verification", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["pantry"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function seed() { return f.run(f.a, "pantry", async context => { await pantry.createZone(context, { name: "Shelf" }); const standard = await pantry.createStandardItem(context, { name: "Rice", category: "Pantry", unit: "kg" }); await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: "Shelf", quantity: 0.5 }); return standard; }); }
  async function v3() {
    await f.pool.query("DROP TABLE pantry_stock_booking_events, pantry_stock_bookings");
    await f.pool.query("DROP TRIGGER monura_pantry_reference_immutable ON pantry_standard_items");
    await f.pool.query("ALTER TABLE pantry_standard_items DROP COLUMN reference_id");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='pantry' AND version>=4");
    resetModuleDatabaseReadinessForTesting("pantry");
  }
  it("backfills UUIDs without changing legacy records and keeps them over restart", async () => {
    const standard = await seed();
    const previous = (await f.pool.query("SELECT to_jsonb(s)-'reference_id' AS data FROM pantry_standard_items s")).rows;
    const items = (await f.pool.query("SELECT * FROM items")).rows;
    await v3(); const ledger = (await f.pool.query("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='pantry' ORDER BY version")).rows;
    await ensureDatabase(["pantry"]); await f.grant();
    expect((await f.pool.query("SELECT to_jsonb(s)-'reference_id' AS data FROM pantry_standard_items s")).rows).toEqual(previous);
    expect((await f.pool.query("SELECT * FROM items")).rows).toEqual(items);
    expect(ledger.map(row => row.checksum)).toEqual(PANTRY_MIGRATIONS.slice(0, 3).map(migration => migration.checksum));
    const upgraded = await f.run(f.a, "pantry", context => pantry.getStandardItem(context, standard.id));
    expect(upgraded?.referenceId).toMatch(/^[0-9a-f-]{36}$/);
    resetModuleDatabaseReadinessForTesting("pantry"); await ensureDatabase(["pantry"]);
    expect(await f.run(f.a, "pantry", context => pantry.getStandardItem(context, standard.id))).toEqual(upgraded);
  });
  it("rolls back column/index/trigger publication together and can retry", async () => {
    await seed(); await v3();
    await f.pool.query("CREATE FUNCTION fail_reference_migration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic reference failure'; END $$");
    await f.pool.query("CREATE TRIGGER fail_reference_migration BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN(NEW.module_id='pantry' AND NEW.version=4) EXECUTE FUNCTION fail_reference_migration()");
    await expect(ensureDatabase(["pantry"])).rejects.toThrow("synthetic reference failure");
    expect((await f.pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='pantry_standard_items' AND column_name='reference_id'")).rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='pantry' ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    await f.pool.query("DROP TRIGGER fail_reference_migration ON monura_module_migrations");
    resetModuleDatabaseReadinessForTesting("pantry"); await ensureDatabase(["pantry"]);
  });
  it.each([
    ["ALTER TABLE pantry_standard_items DISABLE ROW LEVEL SECURITY", "unsafe household policy"],
    ["ALTER TABLE items DROP CONSTRAINT items_household_standard_item_fkey", "unsafe household references"],
    ["DROP TRIGGER monura_pantry_reference_immutable ON pantry_standard_items", "immutable-reference trigger"],
    ["ALTER TABLE pantry_standard_items DISABLE TRIGGER monura_pantry_reference_immutable", "immutable-reference trigger"],
    ["CREATE OR REPLACE FUNCTION monura_pantry_reference_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$", "immutable-reference trigger"],
    ["ALTER FUNCTION monura_pantry_reference_immutable() SECURITY DEFINER", "immutable-reference trigger"],
    ["ALTER TABLE pantry_standard_items ALTER COLUMN reference_id SET DEFAULT '00000000-0000-4000-8000-000000000001'::uuid", "defaults differ"],
    ["ALTER TABLE pantry_standard_items ALTER COLUMN reference_id DROP NOT NULL", "columns differ"],
    ["DROP INDEX idx_pantry_standard_items_reference", "invalid index or predicate"],
    ["DROP INDEX idx_pantry_standard_items_reference; CREATE UNIQUE INDEX idx_pantry_standard_items_reference ON pantry_standard_items(reference_id) WHERE false", "invalid index or predicate"],
    ["DROP INDEX idx_zones_name_lower_unique", "invalid index or predicate"]
  ])("rejects reference/old contract drift: %s", async (sql, message) => {
    await f.pool.query(sql); resetModuleDatabaseReadinessForTesting("pantry");
    await expect(ensureDatabase(["pantry"])).rejects.toThrow(message);
  });
});
