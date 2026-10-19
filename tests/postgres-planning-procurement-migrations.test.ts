import { queryHouseholdDatabase } from "@/lib/server/households/context";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { provisionHouseholdDatabaseRole, verifyHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { PLANNING_MIGRATIONS, PLANNING_OWNED_TABLES } from "@/lib/server/modules/planning/migrations";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describePg("Planning v5 preview/origin migration", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["planning"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function downgrade() {
    await f.pool.query("DROP TABLE planning_procurement_previews");
    await f.pool.query("ALTER TABLE shopping_list_items DROP COLUMN source, DROP COLUMN run_id, DROP COLUMN ingredient_id, DROP COLUMN structured_quantity, DROP COLUMN provenance, DROP COLUMN purchase_generation");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='planning' AND version=5");
    resetModuleDatabaseReadinessForTesting("planning");
  }
  it("preserves arbitrary legacy text, checked flags, IDs and prior migration payloads", async () => {
    await downgrade();
    const list = (await f.pool.query("INSERT INTO shopping_lists(household_id,name,created_at,updated_at) VALUES ($1,'Legacy','x','x') RETURNING id", [f.a])).rows[0];
    const item = (await f.pool.query("INSERT INTO shopping_list_items(household_id,shopping_list_id,name,amount,unit,is_checked,notes,created_at,updated_at) VALUES ($1,$2,'Rice','one or two bags','pack',true,'Keep','x','x') RETURNING *", [f.a, list.id])).rows[0];
    await ensureDatabase(["planning"]);
    expect((await f.pool.query("SELECT * FROM shopping_list_items WHERE id=$1", [item.id])).rows[0]).toMatchObject({ ...item, source: "manual", run_id: null, ingredient_id: null, structured_quantity: null, provenance: [], purchase_generation: null });
    const ledger = (await f.pool.query("SELECT version,checksum FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows;
    expect(ledger.map(row => row.checksum)).toEqual(PLANNING_MIGRATIONS.map(row => row.checksum));
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
  });
  it("rolls back additive schema and ledger publication on a late migration error and retries cleanly", async () => {
    await downgrade();
    await f.pool.query("CREATE FUNCTION reject_v5() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic v5 failure'; END $$");
    await f.pool.query("CREATE TRIGGER reject_v5 BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN (NEW.module_id='planning' AND NEW.version=5) EXECUTE FUNCTION reject_v5()");
    await expect(ensureDatabase(["planning"])).rejects.toThrow("synthetic v5 failure");
    expect((await f.pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='shopping_list_items' AND column_name='source'")).rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning' AND version=5")).rows).toEqual([]);
    await f.pool.query("DROP TRIGGER reject_v5 ON monura_module_migrations"); resetModuleDatabaseReadinessForTesting("planning"); await ensureDatabase(["planning"]);
  });
  it("keeps owning role grants, Planning-only admission and restrictive purge/reinstall connected", async () => {
    await verifyHouseholdDatabaseRole(["planning"]);
    await f.pool.query(`REVOKE ALL ON planning_procurement_previews FROM ${f.role}`);
    await expect(verifyHouseholdDatabaseRole(["planning"])).rejects.toThrow("required data grants");
    await expect(f.run(f.a, "planning", context => queryHouseholdDatabase(context, "planning", "SELECT id FROM planning_procurement_previews"))).rejects.toThrow();
    await f.pool.query(`GRANT SELECT ON planning_procurement_previews TO ${f.role}`);
    await expect(verifyHouseholdDatabaseRole(["planning"])).rejects.toThrow("required data grants");
    await provisionHouseholdDatabaseRole(["planning"]); await verifyHouseholdDatabaseRole(["planning"]);
    process.env.MONURA_ENABLED_MODULES = "pantry";
    const plan = await planModuleDataPurge("planning");
    expect(plan.tables.map(row => row.name)).toEqual([...PLANNING_OWNED_TABLES]);
    expect(plan.tables.findIndex(row => row.name === "planning_procurement_previews")).toBeLessThan(plan.tables.findIndex(row => row.name === "planning_procurement_runs"));
    await purgeModuleData("planning", plan.planHash);
    process.env.MONURA_ENABLED_MODULES = "planning"; await ensureDatabase(["planning"]); await f.grant();
    expect((await f.pool.query("SELECT id FROM planning_procurement_previews")).rows).toEqual([]);
  });
  it.each([
    ["ALTER TABLE planning_procurement_previews DISABLE ROW LEVEL SECURITY", "unsafe household policy"],
    ["ALTER POLICY monura_household_boundary ON planning_procurement_previews USING (true) WITH CHECK (true)", "unsafe household policy"],
    ["ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_items_run_fkey", "unsafe household references"],
    ["ALTER TABLE planning_procurement_previews DROP CONSTRAINT planning_previews_run_fkey", "unsafe household references"],
    ["ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_items_origin_valid", "changed validated check"],
    ["ALTER TABLE shopping_list_items ALTER COLUMN structured_quantity TYPE NUMERIC(16,4)", "precision"],
    ["ALTER TABLE shopping_list_items ALTER COLUMN source SET DEFAULT 'recipe_run'", "defaults differ"],
    ["DROP INDEX idx_shopping_items_open_generated; CREATE UNIQUE INDEX idx_shopping_items_open_generated ON shopping_list_items(household_id,run_id,ingredient_id) WHERE false", "invalid index or predicate"],
    ["ALTER TABLE planning_procurement_previews DISABLE TRIGGER monura_planning_preview_immutable", "unsafe immutable-preview trigger"],
    ["ALTER FUNCTION monura_planning_preview_immutable() SECURITY DEFINER", "unsafe immutable-preview trigger"]
  ])("rejects unsafe schema drift: %s", async (sql, message) => {
    await f.pool.query(sql); resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase(["planning"])).rejects.toThrow(message);
  });
});
