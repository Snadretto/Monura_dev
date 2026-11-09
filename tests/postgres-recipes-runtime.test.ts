import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { MODULE_IDS, type ModuleId } from "@/lib/modules";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { ensureDatabase, ensureModuleDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { assertPlanningRuntime } from "@/lib/server/core/recipes-handover-state";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { LEGACY_RECIPE_TABLES, RECIPES_TABLES, RETAINED_PLANNING_TABLES } from "@/lib/server/modules/recipes/ownership";
import * as recipes from "@/lib/server/modules/recipes/service";
import * as planning from "@/lib/server/modules/planning/service";
import * as pantry from "@/lib/server/modules/pantry/service";
import { GET as book } from "@/app/api/recipes/route";
import { GET as manifest } from "@/app/api/modules/route";
import { POST as meal } from "@/app/api/recipes/meals/route";
import { PUT as link } from "@/app/api/recipes/ingredients/[id]/pantry-link/route";
import { POST as createRun } from "@/app/api/planning/procurement-runs/route";
import { POST as preview } from "@/app/api/planning/procurement-runs/[id]/preview/route";
import { POST as confirm } from "@/app/api/planning/procurement-runs/[id]/confirm/route";

// No catalog/readiness, authorization, service, SQL or transport mock.
const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
const params = (id: string) => ({ params: Promise.resolve({id}) });
const sessions: string[] = [];
async function login(f: Awaited<ReturnType<typeof postgresRecipesFixture>>) {
  const id = await createSession({access_token:"synthetic",expires_in:3600},{username:"both",displayName:"Synthetic",email:"synthetic@example.invalid"},{issuer:f.issuer,subject:"both"},"synthetic");
  sessions.push(id); await selectSessionHousehold(id,f.a,(await getActiveSession(id)).session!.revision); return id;
}
async function request(id: string, path: string, method = "GET", data?: unknown) {
  const s = (await getActiveSession(id)).session!;
  return new NextRequest(origin+path,{method,headers:{cookie:`monura_session=${id}`,origin,"content-type":"application/json","X-Monura-Context":s.revision,"X-Monura-CSRF":s.csrfToken},...(data === undefined ? {} : {body:JSON.stringify(data)})});
}

suite("production Recipes runtime module matrix", () => {
  afterEach(() => { sessions.splice(0).forEach(removeSession); });
  it.each(([ ["recipes"], ["planning"], ["recipes","pantry"], ["recipes","planning"], ["pantry","planning"], ["pantry","planning","recipes"] ] as ModuleId[][]).map(ids=>({ids})))("initializes only the owning end schemas for $ids without readiness overrides", async ({ids}) => {
    const f = await postgresRecipesFixture(ids,"runtime");
    try {
      await f.reset(); const id = await login(f);
      const expected = MODULE_IDS.filter(owner => ids.includes(owner));
      expect((await (await manifest(await request(id,"/api/modules"))).json()).enabledModuleIds).toEqual(expected);
      const ledger = (await f.pool.query("SELECT module_id,max(version)::int AS version FROM monura_module_migrations GROUP BY module_id ORDER BY module_id")).rows;
      expect(ledger).toEqual([...ids].sort().map(module_id=>({module_id,version:module_id === "planning" ? 7 : module_id === "recipes" ? 1 : 4})));
      expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])",[LEGACY_RECIPE_TABLES])).rows).toEqual([]);
      const response = await book(await request(id,"/api/recipes"));
      expect(response.status).toBe(ids.includes("recipes") ? 200 : 404);
      if (ids.includes("recipes")) {
        await f.run(f.a,"recipes",c=>recipes.createIngredient(c,{name:"Private A",unit:"g"}));
        expect(await f.run(f.b,"recipes",c=>recipes.fetchIngredients(c))).toEqual([]);
      }
      if (ids.includes("planning")) expect(await assertPlanningRuntime(f.pool)).toBe("separated");
      resetModuleDatabaseReadinessForTesting(); await ensureDatabase(expected); await f.grant();
      expect((await f.pool.query("SELECT action FROM monura_household_audit WHERE action LIKE 'operator.recipes-handover.%'")).rows).toEqual([]);
    } finally { await f.close(); }
  });
});

suite("owning runtime lifecycle and atomic fresh initialization", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  beforeAll(async () => { f = await postgresRecipesFixture(["pantry","planning","recipes"],"runtime"); });
  beforeEach(async () => { await f.reset(); });
  afterEach(() => { sessions.splice(0).forEach(removeSession); });
  afterAll(async () => { await f?.close(); });
  const own = <T>(owner: ModuleId, work: Parameters<typeof f.run<T>>[2]) => f.run(f.a,owner,work);
  async function snapshot(tables: readonly string[]) {
    return Promise.all(tables.map(async table => ({table,rows:(await f.pool.query(`SELECT to_jsonb(t)::text AS value FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows})));
  }
  async function seed() {
    const id = await login(f);
    const ingredient = await own("recipes",c=>recipes.createIngredient(c,{name:"Rice",unit:"g"}));
    const recipe = (await own("recipes",c=>recipes.createRecipe(c,{title:"Runtime meal",base_servings:"1",ingredients:[{ingredient_id:ingredient.id,quantity:"100",unit:"g"}]})))!;
    const standard = await own("pantry",c=>pantry.createStandardItem(c,{name:"Explicit Rice identity",category:"Pantry",unit:"g"}));
    await own("pantry",async c=>{await pantry.createZone(c,{name:"Shelf"});await pantry.createItem(c,{standard_item_id:standard.id,storage_zone:"Shelf",quantity:25,minimum_quantity:0});});
    expect((await link(await request(id,"/api/recipes/x","PUT",{expected_revision:1,standard_item_id:standard.id,reference_id:standard.referenceId}),params(ingredient.id))).status).toBe(200);
    expect((await meal(await request(id,"/api/recipes/meals","POST",{recipe_id:recipe.id,scheduled_on:"2026-11-09",target_servings:"1"}))).status).toBe(201);
    const list = await own("planning",c=>planning.createShoppingList(c,{name:"Historical weekly"}));
    const run = (await (await createRun(await request(id,"/api/planning/procurement-runs","POST",{start_on:"2026-11-09",end_on:"2026-11-15",shopping_list_id:list.id}))).json()).run;
    const response = await preview(await request(id,"/api/planning/x","POST",{expected_revision:1}),params(run.id));
    expect(response.status).toBe(201); const p = (await response.json()).preview;
    expect(p.result.lines[0].purchase).toBe("75");
    expect((await confirm(await request(id,"/api/planning/x","POST",{preview_id:p.id,expected_revision:p.runRevision,expiry_decisions:[],purchase_decisions:[],acknowledgements:p.result.requiredAcknowledgements}),params(run.id))).status).toBe(200);
    const generated = (await own("planning",c=>planning.getShoppingList(c,list.id)))!.items[0];
    await own("planning",c=>planning.updateShoppingListItem(c,generated.id,{is_checked:true}));
    await own("recipes",c=>recipes.updateRecipe(c,recipe.id,{expected_revision:1,archived:true}));
    return {id,run,list};
  }
  async function closeRun(id: string) {
    await own("planning",async c=>{const run=(await planning.fetchProcurementRuns(c)).find(row=>row.id===id)!;await planning.finishProcurementRun(c,id,{expected_revision:run.revision,inventory_reconciled:true},"closed");});
  }
  it.each([ ["planning","recipes"], ["recipes","planning"] ] as const)("purges/reinstalls %s then %s while preserving the other owner and Core", async (first,second) => {
    const seeded = await seed(); await closeRun(seeded.run.id);
    for (const target of [first,second]) {
      const preserved = target === "planning" ? RECIPES_TABLES : RETAINED_PLANNING_TABLES;
      const before = await snapshot(preserved), core = await snapshot(["monura_households","monura_household_memberships","monura_household_modules","monura_household_audit"]);
      process.env.MONURA_ENABLED_MODULES = MODULE_IDS.filter(id=>id !== target && ["pantry","planning","recipes"].includes(id)).join(",");
      const plan = await planModuleDataPurge(target); await purgeModuleData(target,plan.planHash);
      expect(await snapshot(preserved)).toEqual(before); expect(await snapshot(core.map(row=>row.table))).toEqual(core);
      process.env.MONURA_ENABLED_MODULES = "pantry,planning,recipes";
      await ensureModuleDatabase(target); await f.grant();
      expect(await snapshot(preserved)).toEqual(before);
      expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id=$1 ORDER BY version",[target])).rows).toHaveLength(target === "planning" ? 7 : 1);
      if (target === "planning") expect(await own("planning",c=>planning.fetchShoppingLists(c))).toEqual([]);
      else expect(await own("recipes",c=>recipes.fetchRecipes(c))).toEqual([]);
    }
  });
  it("refuses Recipes purge while any active Planning run remains, including disabled assignments", async () => {
    await seed(); process.env.MONURA_ENABLED_MODULES="pantry,planning";
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE module_id='planning'");
    await expect(planModuleDataPurge("recipes")).rejects.toThrow("active Planning");
    expect((await f.pool.query("SELECT count(*)::int AS count FROM recipes_recipes")).rows[0].count).toBe(1);
  });
  it("preserves all owning data through global and household disable/re-enable", async () => {
    const seeded = await seed(), before = await snapshot([...RECIPES_TABLES,...RETAINED_PLANNING_TABLES]);
    process.env.MONURA_ENABLED_MODULES="pantry";
    expect((await book(await request(seeded.id,"/api/recipes"))).status).toBe(404);
    process.env.MONURA_ENABLED_MODULES="pantry,planning,recipes";
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE module_id='recipes'");
    expect((await book(await request(seeded.id,"/api/recipes"))).status).toBe(404);
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=true WHERE module_id='recipes'");
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(); await f.grant();
    expect((await book(await request(seeded.id,"/api/recipes"))).status).toBe(200);
    expect(await snapshot([...RECIPES_TABLES,...RETAINED_PLANNING_TABLES])).toEqual(before);
  });
  it("rolls back every fresh Planning intermediate and ledger row on late failure, then retries", async () => {
    process.env.MONURA_ENABLED_MODULES="pantry,recipes";
    const plan = await planModuleDataPurge("planning"); await purgeModuleData("planning",plan.planHash);
    const before = await snapshot(RECIPES_TABLES);
    await f.pool.query(`CREATE FUNCTION reject_runtime_head() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic late runtime failure'; END $$;
      CREATE TRIGGER reject_runtime_head BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN (NEW.module_id='planning' AND NEW.version=7) EXECUTE FUNCTION reject_runtime_head()`);
    process.env.MONURA_ENABLED_MODULES="pantry,planning,recipes";
    await expect(ensureModuleDatabase("planning")).rejects.toThrow("synthetic late runtime failure");
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id='planning'")).rows).toEqual([]);
    expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[])",[[...LEGACY_RECIPE_TABLES,...RETAINED_PLANNING_TABLES]])).rows).toEqual([]);
    expect(await snapshot(RECIPES_TABLES)).toEqual(before);
    await f.pool.query("DROP TRIGGER reject_runtime_head ON monura_module_migrations; DROP FUNCTION reject_runtime_head()");
    await ensureModuleDatabase("planning"); await f.grant();
    expect(await assertPlanningRuntime(f.pool)).toBe("separated");
  });
});
