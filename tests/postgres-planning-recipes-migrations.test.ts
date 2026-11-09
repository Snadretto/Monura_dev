import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { provisionHouseholdDatabaseRole, verifyHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { PLANNING_MIGRATIONS, PLANNING_OWNED_TABLES } from "@/lib/server/modules/planning/migrations";
import * as planning from "@/lib/server/modules/planning/service";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
import { dropProcurementSchema } from "./helpers/procurement-schema";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const recipeTables = ["planning_recipe_ingredients", "planning_recipes", "planning_ingredients"];

describeWithPostgres("Planning recipe migration, schema verification and lifecycle", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["planning"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function tableNames() {
    return (await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1 ORDER BY table_name", [f.schema])).rows.map(row => row.table_name);
  }
  async function downgradeToV2() {
    await dropProcurementSchema(f.pool);
    await f.pool.query(`DROP TABLE planning_procurement_runs,planning_meal_ingredients,planning_meals,${recipeTables.join(", ")}`);
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='planning' AND version>=3");
    resetModuleDatabaseReadinessForTesting("planning");
  }
  async function seed() {
    return f.run(f.a, "planning", async context => {
      const ingredient = await planning.createPlanningIngredient(context, { name: "Rice", unit: "g" });
      const recipe = await planning.createRecipe(context, { title: "Rice bowl", base_servings: "2", instructions: "Cook",
        ingredients: [{ ingredient_id: ingredient.id, quantity: "300", unit: "g", note: "" }] });
      const list = await planning.createShoppingList(context, { name: "Legacy shopping", notes: "Keep notes" });
      await planning.createShoppingListItem(context, list.id, { name: "Rice", amount: "one bag", is_checked: true });
      return { ingredient, recipe, list };
    });
  }

  it("appends v3 to existing household shopping data without changing historical payloads", async () => {
    const { list } = await seed();
    const historicLedger = (await f.pool.query("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='planning' AND version<=2 ORDER BY version")).rows;
    const previousList = await f.run(f.a, "planning", context => planning.getShoppingList(context, list.id));
    await downgradeToV2();
    await ensureDatabase(["planning"]); await f.grant();
    expect((await f.pool.query("SELECT version,name,checksum FROM monura_module_migrations WHERE module_id='planning' AND version<=2 ORDER BY version")).rows).toEqual(historicLedger);
    expect(historicLedger.map(row => row.checksum)).toEqual(PLANNING_MIGRATIONS.slice(0, 2).map(migration => migration.checksum));
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }]);
    expect(await f.run(f.a, "planning", context => planning.getShoppingList(context, list.id))).toEqual(previousList);
    expect(await f.run(f.a, "planning", context => planning.fetchRecipes(context))).toEqual([]);
    for (const table of recipeTables) expect(await tableNames()).toContain(table);
    expect(await tableNames()).not.toContain("pantry_standard_items");
  });

  it("rolls back new DDL and ledger together when migration publication fails, then retries", async () => {
    const { list } = await seed();
    await downgradeToV2();
    await f.pool.query(`CREATE FUNCTION reject_recipe_migration() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic migration failure'; END $$`);
    await f.pool.query(`CREATE TRIGGER reject_recipe_migration BEFORE INSERT ON monura_module_migrations
      FOR EACH ROW WHEN (NEW.module_id='planning' AND NEW.version=3) EXECUTE FUNCTION reject_recipe_migration()`);
    await expect(ensureDatabase(["planning"])).rejects.toThrow("synthetic migration failure");
    for (const table of recipeTables) expect(await tableNames()).not.toContain(table);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning' ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }]);
    expect((await f.pool.query("SELECT name FROM shopping_lists WHERE id=$1", [list.id])).rows[0].name).toBe(list.name);
    await f.pool.query("DROP TRIGGER reject_recipe_migration ON monura_module_migrations");
    resetModuleDatabaseReadinessForTesting("planning");
    await ensureDatabase(["planning"]); await f.grant();
    expect(await f.run(f.a, "planning", context => planning.fetchRecipes(context))).toEqual([]);
  });

  it("preserves recipe rows and snapshots on restart and global disable/reactivation", async () => {
    const { recipe } = await seed();
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
    expect(await f.run(f.a, "planning", context => planning.getRecipe(context, recipe.id))).toEqual(recipe);
    process.env.MONURA_ENABLED_MODULES = "pantry";
    await expect(f.run(f.a, "planning", context => planning.fetchRecipes(context))).rejects.toThrow("Not found");
    process.env.MONURA_ENABLED_MODULES = "planning";
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
    expect(await f.run(f.a, "planning", context => planning.getRecipe(context, recipe.id))).toEqual(recipe);
  });

  it("provisions UUID tables without inventing sequences and rejects missing grants", async () => {
    await f.pool.query(`REVOKE ALL ON planning_ingredients, planning_recipes, planning_recipe_ingredients FROM ${f.role}`);
    await expect(f.run(f.a, "planning", context => planning.fetchRecipes(context))).rejects.toThrow();
    await provisionHouseholdDatabaseRole(["planning"]);
    await verifyHouseholdDatabaseRole(["planning"]);
    expect((await seed()).recipe.title).toBe("Rice bowl");
    expect((await f.pool.query("SELECT relname FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relkind='S' AND relname LIKE 'planning_%'")).rows).toEqual([]);
  });

  it("includes all recipe data in the restrictive purge inventory and preserves Core", async () => {
    const { recipe } = await seed();
    const core = (await f.pool.query("SELECT id,name FROM monura_households ORDER BY id")).rows;
    process.env.MONURA_ENABLED_MODULES = "pantry";
    const plan = await planModuleDataPurge("planning");
    expect(plan.tables.map(row => row.name)).toEqual([...PLANNING_OWNED_TABLES]);
    expect(plan.tables.find(row => row.name === "planning_recipes")?.rowCount).toBe(1);
    await purgeModuleData("planning", plan.planHash);
    for (const table of PLANNING_OWNED_TABLES) expect(await tableNames()).not.toContain(table);
    expect((await f.pool.query("SELECT id,name FROM monura_households ORDER BY id")).rows).toEqual(core);
    process.env.MONURA_ENABLED_MODULES = "planning";
    await ensureDatabase(["planning"]); await f.grant();
    expect(await f.run(f.a,"planning",context => planning.fetchShoppingLists(context))).toEqual([]);
    expect(await tableNames()).not.toContain("planning_recipes");
  });

  it.each([
    ["ALTER TABLE planning_recipes DISABLE ROW LEVEL SECURITY", "unsafe household policy"],
    ["ALTER POLICY monura_household_boundary ON planning_ingredients USING (TRUE) WITH CHECK (TRUE)", "unsafe household policy"],
    ["ALTER TABLE planning_recipe_ingredients DROP CONSTRAINT planning_recipe_ingredients_ingredient_fkey", "unsafe household references"],
    ["ALTER TABLE planning_recipe_ingredients DROP CONSTRAINT planning_recipe_ingredients_quantity_valid", "check"],
    ["ALTER TABLE planning_recipes DROP CONSTRAINT planning_recipes_servings_valid; ALTER TABLE planning_recipes ADD CONSTRAINT planning_recipes_servings_valid CHECK (TRUE)", "changed validated check"],
    ["ALTER TABLE planning_recipes ALTER COLUMN base_servings TYPE NUMERIC(10,4)", "precision"],
    ["DROP INDEX idx_planning_ingredients_name", "idx_planning_ingredients_name"],
    ["DROP INDEX idx_planning_ingredients_name; CREATE UNIQUE INDEX idx_planning_ingredients_name ON planning_ingredients(household_id,LOWER(name)) WHERE false", "changed predicate"],
    ["ALTER TABLE planning_recipe_ingredients DROP CONSTRAINT planning_recipe_ingredients_order_unique", "planning_recipe_ingredients_order_unique"]
  ])("rejects schema drift before backend use: %s", async (sql, message) => {
    await f.pool.query(sql);
    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase(["planning"])).rejects.toThrow(message);
  });
});
