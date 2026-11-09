import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { provisionHouseholdDatabaseRole, verifyHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { PLANNING_MIGRATIONS, PLANNING_OWNED_TABLES } from "@/lib/server/modules/planning/migrations";
import * as planning from "@/lib/server/modules/planning/service";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
import { dropProcurementSchema } from "./helpers/procurement-schema";
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const newTables = ["planning_procurement_runs", "planning_meal_ingredients", "planning_meals"];
describePg("Planning v4 migration and operational boundaries", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["planning"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function seed() { return f.run(f.a, "planning", async context => {
    const ingredient = await planning.createPlanningIngredient(context, { name: "Rice", unit: "g" });
    const recipe = await planning.createRecipe(context, { title: "Rice bowl", base_servings: "2", ingredients: [{ ingredient_id: ingredient.id, quantity: "300", unit: "g" }] });
    const list = await planning.createShoppingList(context, { name: "Existing list", notes: "Preserve" });
    await planning.createShoppingListItem(context, list.id, { name: "Rice", amount: "one bag", is_checked: true });
    return { recipe, list };
  }); }
  async function downgrade() {
    await dropProcurementSchema(f.pool);
    await f.pool.query(`DROP TABLE ${newTables.join(",")}`);
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='planning' AND version=4");
    resetModuleDatabaseReadinessForTesting("planning");
  }
  it("appends only v4 and preserves the recipe/shopping data and historical checksums", async () => {
    const { recipe, list } = await seed();
    const oldList = await f.run(f.a, "planning", context => planning.getShoppingList(context, list.id));
    const ledger = (await f.pool.query("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='planning' AND version<=3 ORDER BY version")).rows;
    await downgrade(); await ensureDatabase(["planning"]); await f.grant();
    expect((await f.pool.query("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='planning' AND version<=3 ORDER BY version")).rows).toEqual(ledger);
    expect(ledger.map(row => row.checksum)).toEqual(PLANNING_MIGRATIONS.slice(0, 3).map(migration => migration.checksum));
    expect(await f.run(f.a, "planning", context => planning.getRecipe(context, recipe.id))).toEqual(recipe);
    expect(await f.run(f.a, "planning", context => planning.getShoppingList(context, list.id))).toEqual(oldList);
    expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name LIKE 'pantry_%'")).rows).toEqual([]);
  });
  it("rolls back new DDL and ledger atomically on publication failure", async () => {
    await seed(); await downgrade();
    await f.pool.query("CREATE FUNCTION fail_meal_migration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic v4 failure'; END $$");
    await f.pool.query("CREATE TRIGGER fail_meal_migration BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN (NEW.module_id='planning' AND NEW.version=4) EXECUTE FUNCTION fail_meal_migration()");
    await expect(ensureDatabase(["planning"])).rejects.toThrow("synthetic v4 failure");
    expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])", [newTables])).rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    await f.pool.query("DROP TRIGGER fail_meal_migration ON monura_module_migrations");
    resetModuleDatabaseReadinessForTesting("planning"); await ensureDatabase(["planning"]);
  });
  it("preserves meals/run on restart, requires grants, and purges children before Core references", async () => {
    const { recipe, list } = await seed();
    const meal = await f.run(f.a, "planning", context => planning.createPlannedMeal(context, { recipe_id: recipe.id, scheduled_on: "2026-10-19", target_servings: "4" }));
    await f.run(f.a, "planning", context => planning.createProcurementRun(context, { start_on: "2026-10-19", end_on: "2026-11-01", shopping_list_id: list.id }));
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
    expect(await f.run(f.a, "planning", context => planning.getPlannedMeal(context, meal!.id))).toEqual(meal);
    await f.pool.query(`REVOKE ALL ON planning_meals FROM ${f.role}`);
    await expect(f.run(f.a, "planning", context => planning.fetchPlannedMeals(context, "2026-10-19", "2026-10-25"))).rejects.toThrow();
    await provisionHouseholdDatabaseRole(["planning"]); await verifyHouseholdDatabaseRole(["planning"]);
    process.env.MONURA_ENABLED_MODULES = "pantry";
    await expect(f.run(f.a, "planning", context => planning.getPlannedMeal(context, meal!.id))).rejects.toThrow("Not found");
    process.env.MONURA_ENABLED_MODULES = "planning";
    expect(await f.run(f.a, "planning", context => planning.getPlannedMeal(context, meal!.id))).toEqual(meal);
    process.env.MONURA_ENABLED_MODULES = "pantry";
    const plan = await planModuleDataPurge("planning");
    expect(plan.tables.map(table => table.name)).toEqual([...PLANNING_OWNED_TABLES]);
    expect(plan.tables.find(table => table.name === "planning_meals")?.rowCount).toBe(1);
    await purgeModuleData("planning", plan.planHash);
    expect((await f.pool.query("SELECT count(*)::int AS count FROM monura_households")).rows[0].count).toBe(3);
    process.env.MONURA_ENABLED_MODULES = "planning"; await ensureDatabase(["planning"]); await f.grant();
    expect(await f.run(f.a,"planning",context=>planning.fetchProcurementRuns(context))).toEqual([]);
    expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='planning_meals'")).rows).toEqual([]);
  });
  it.each([
    ["ALTER TABLE planning_meals DISABLE ROW LEVEL SECURITY", "unsafe household policy"],
    ["ALTER POLICY monura_household_boundary ON planning_procurement_runs USING (true) WITH CHECK (true)", "unsafe household policy"],
    ["ALTER TABLE planning_meal_ingredients DROP CONSTRAINT planning_meal_ingredients_ingredient_fkey", "unsafe household references"],
    ["ALTER TABLE planning_procurement_runs DROP CONSTRAINT planning_procurement_runs_list_fkey", "unsafe household references"],
    ["ALTER TABLE planning_meals DROP CONSTRAINT planning_meals_target_valid; ALTER TABLE planning_meals ADD CONSTRAINT planning_meals_target_valid CHECK (TRUE)", "changed validated check"],
    ["ALTER TABLE planning_meals ALTER COLUMN target_servings TYPE NUMERIC(10,4)", "precision"],
    ["ALTER TABLE planning_meals ALTER COLUMN revision SET DEFAULT 2", "defaults differ"],
    ["ALTER TABLE planning_meal_ingredients DROP CONSTRAINT planning_meal_ingredients_order_unique", "planning_meal_ingredients_order_unique"],
    ["DROP INDEX idx_planning_procurement_runs_active; CREATE UNIQUE INDEX idx_planning_procurement_runs_active ON planning_procurement_runs(household_id) WHERE false", "invalid index or predicate"],
    ["ALTER TABLE planning_procurement_runs DROP CONSTRAINT planning_procurement_runs_dates_valid", "changed validated check"]
  ])("rejects unsafe v4 drift: %s", async (sql, message) => {
    await f.pool.query(sql); resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase(["planning"])).rejects.toThrow(message);
  });
});
