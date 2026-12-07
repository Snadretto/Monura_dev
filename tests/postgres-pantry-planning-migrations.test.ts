import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting, type DatabasePool } from "@/lib/server/db";
import { PANTRY_MIGRATIONS } from "@/lib/server/modules/pantry/migrations";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as planning from "@/lib/server/modules/planning/service";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describeWithPostgres("Pantry and Planning household migration safety", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function legacy() {
    await f.pool.query("DROP TABLE pantry_stock_booking_events, pantry_stock_bookings, planning_starter_recipe_imports, planning_starter_ingredient_links, items, zones, pantry_standard_items, shopping_list_items, shopping_lists, planning_procurement_previews, planning_procurement_runs, planning_meal_ingredients, planning_meals, planning_recipe_ingredients, planning_recipes, planning_ingredients");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id IN ('pantry', 'planning')");
    for (const [owner, migrations] of [["pantry", PANTRY_MIGRATIONS.slice(0, 2)], ["planning", PLANNING_MIGRATIONS.slice(0, 1)]] as const) {
      for (const migration of migrations) {
        await migration.up(f.pool as unknown as DatabasePool);
        await f.pool.query("INSERT INTO monura_module_migrations (module_id, version, name, checksum, duration_ms) VALUES ($1, $2, $3, $4, 0)",
          [owner, migration.version, migration.name, migration.checksum]);
      }
    }
    resetModuleDatabaseReadinessForTesting();
    await f.pool.query("INSERT INTO zones (id, name, floor, room, details, created_at, updated_at) VALUES (11, 'Kitchen', '', '', '', '2026-01-01', '2026-01-01')");
    await f.pool.query("INSERT INTO pantry_standard_items (id, name, category, unit, created_at, updated_at) VALUES (21, 'Rice', 'Pantry', 'kg', '2026-01-01', '2026-01-01')");
    await f.pool.query("INSERT INTO items (id, name, category, storage_zone, quantity, unit, minimum_quantity, standard_item_id, created_at, updated_at) VALUES (31, 'Rice', 'Pantry', 'Kitchen', 1.234, 'kg', 2, 21, '2026-01-01', '2026-01-01')");
    await f.pool.query("INSERT INTO shopping_lists (id, name, notes, created_at, updated_at) VALUES (41, 'Weekly shopping', 'Legacy notes', '2026-01-01', '2026-01-01')");
    await f.pool.query("INSERT INTO shopping_list_items (id, shopping_list_id, name, created_at, updated_at) VALUES (51, 41, 'Rice', '2026-01-01', '2026-01-01')");
  }
  async function confirm() {
    await f.pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [f.a]);
  }

  it("refuses existing rows without a confirmed anchor and rolls back schema and ledger", async () => {
    await legacy();
    await expect(ensureDatabase(["pantry"])).rejects.toThrow("Confirm monura_legacy_household");
    await expect(ensureDatabase(["planning"])).rejects.toThrow("Confirm monura_legacy_household");
    expect((await f.pool.query("SELECT module_id, version FROM monura_module_migrations ORDER BY module_id, version")).rows).toEqual([
      { module_id: "pantry", version: 1 }, { module_id: "pantry", version: 2 }, { module_id: "planning", version: 1 }
    ]);
    expect((await f.pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name IN ('items', 'shopping_lists') AND column_name = 'household_id'", [f.schema])).rows).toEqual([]);
    expect((await f.pool.query("SELECT quantity, standard_item_id FROM items WHERE id = 31")).rows).toEqual([{ quantity: 1.234, standard_item_id: 21 }]);
    expect((await f.pool.query("SELECT shopping_list_id FROM shopping_list_items WHERE id = 51")).rows).toEqual([{ shopping_list_id: 41 }]);
  });

  it("backfills all five tables only to the confirmed household and preserves IDs and links on restart", async () => {
    await legacy(); await confirm(); await ensureDatabase(["pantry", "planning"]); await f.grant();
    for (const table of ["items", "zones", "pantry_standard_items", "shopping_lists", "shopping_list_items"]) {
      expect((await f.pool.query(`SELECT DISTINCT household_id FROM ${table}`)).rows).toEqual([{ household_id: f.a }]);
    }
    expect(await f.run(f.a, "pantry", context => pantry.getItem(context, 31))).toMatchObject({ id: 31, standardItemId: 21, quantity: 1.234, storageZone: "Kitchen" });
    expect(await f.run(f.a, "planning", context => planning.getShoppingList(context, 41))).toMatchObject({ id: 41, notes: "Legacy notes", items: [expect.objectContaining({ id: 51, shoppingListId: 41 })] });
    expect(await f.run(f.b, "pantry", context => pantry.fetchItems(context))).toEqual([]);
    expect(await f.run(f.b, "planning", context => planning.fetchShoppingLists(context))).toEqual([]);
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["pantry", "planning"]);
    expect((await f.pool.query("SELECT COUNT(*)::int AS total FROM monura_module_migrations")).rows)
      .toEqual([{ total: PANTRY_MIGRATIONS.length + PLANNING_MIGRATIONS.length }]);
    await f.run(f.b, "pantry", context => pantry.createZone(context, { name: "Kitchen" }));
    await f.run(f.b, "pantry", context => pantry.createStandardItem(context, { name: "Rice", category: "Pantry", unit: "kg" }));
  });

  it("rejects drift in the latest RLS policy and keeps routes closed before their callback", async () => {
    await f.pool.query("ALTER POLICY monura_household_boundary ON items USING (TRUE) WITH CHECK (TRUE)");
    resetModuleDatabaseReadinessForTesting("pantry");
    await expect(ensureDatabase(["pantry"])).rejects.toThrow("unsafe household policy");
    let ran = false;
    await expect(f.run(f.a, "pantry", async () => { ran = true; })).rejects.toThrow();
    expect(ran).toBe(false);
  });

  it("rejects a weakened cross-household reference in schema verification and runtime admission", async () => {
    await f.pool.query("ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_list_items_household_list_fkey");
    await f.pool.query("ALTER TABLE shopping_list_items ADD CONSTRAINT unsafe_list_fkey FOREIGN KEY (shopping_list_id) REFERENCES shopping_lists(id)");
    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase(["planning"])).rejects.toThrow("unsafe household references");
    let ran = false;
    await expect(f.run(f.a, "planning", async () => { ran = true; })).rejects.toThrow();
    expect(ran).toBe(false);
  });
});
