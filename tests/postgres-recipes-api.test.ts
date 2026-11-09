import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import * as recipes from "@/lib/server/modules/recipes/service";
import { SWISS_STARTER_CATALOG } from "@/lib/server/modules/recipes/starter-service";
import * as contexts from "@/lib/server/households/context";
import * as loaders from "@/lib/server/module-backend-loader";
import * as fetcher from "@/lib/server/recipe-sources/fetch";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { setHouseholdMembership } from "@/lib/server/core/administration";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as ingredients from "@/app/api/recipes/ingredients/route";
import * as ingredient from "@/app/api/recipes/ingredients/[id]/route";
import * as book from "@/app/api/recipes/route";
import * as recipe from "@/app/api/recipes/[id]/route";
import * as meals from "@/app/api/recipes/meals/route";
import * as meal from "@/app/api/recipes/meals/[id]/route";
import * as refresh from "@/app/api/recipes/meals/[id]/refresh-recipe/route";
import * as starters from "@/app/api/recipes/starter-recipes/route";
import * as preview from "@/app/api/recipes/import/route";
import * as confirm from "@/app/api/recipes/import/confirm/route";
import * as legacy from "@/app/api/planning/recipes/route";

// The production readiness bit stays closed. Only this test-owned catalog is
// advanced; real HTTP parsing, sessions, migrations, grants, RLS and SQL run unchanged.
vi.mock("@/lib/modules", async importOriginal => {
  const { recipesTestCatalog } = await import("./helpers/recipes-test-catalog");
  return recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>());
});

const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

suite("Recipes-only canonical HTTP API with real ownership and cancellation", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(); });
  beforeEach(async () => { vi.restoreAllMocks(); for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { for (const id of sessions) removeSession(id); await f?.close(); });
  const run = <T>(work: (context: contexts.HouseholdContext) => Promise<T>, household = f.a, options: contexts.HouseholdTransactionOptions = {}) =>
    f.run(household,"recipes",work,"both",options);
  async function login(subject = "both", household = f.a) {
    const id = await createSession({access_token:"synthetic",expires_in:3600},{username:subject,displayName:"Synthetic",email:"synthetic@example.invalid"},{issuer:f.issuer,subject},"synthetic-nonce");
    sessions.push(id);
    if (subject !== "admin") await selectSessionHousehold(id,household,(await getActiveSession(id)).session!.revision);
    return id;
  }
  async function request(id: string, path: string, method = "GET", data?: unknown, overrides: Record<string,string> = {}, signal?: AbortSignal) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(origin+path,{method,signal,headers:{cookie:`monura_session=${id}`,origin,"content-type":"application/json","X-Monura-Context":session.revision,"X-Monura-CSRF":session.csrfToken,...overrides},...(data === undefined ? {} : {body:JSON.stringify(data)})});
  }
  const recipeInput = (id: string) => ({title:"Swiss household recipe",base_servings:"4",instructions:"Preserved instructions",source_url:"https://example.org/recipe",ingredients:[{ingredient_id:id,quantity:"300.125",unit:"g",note:"Original line"}]});
  async function seed(household = f.a) {
    return run(async context => { const item = await recipes.createIngredient(context,{name:"Rice",unit:"g"}); return {item,recipe:await recipes.createRecipe(context,recipeInput(item.id))}; },household);
  }
  async function waitForMutex() {
    await expect.poll(async () => (await f.admin.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='advisory'",[f.schema])).rows.length,{timeout:3000,interval:20}).toBeGreaterThan(0);
  }
  async function blockMutex() {
    const connection = await f.pool.connect(); await connection.query("BEGIN");
    await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`monura:recipes-planning:mutation:${f.a}`]);
    return async () => { await connection.query("ROLLBACK"); connection.release(); };
  }
  it("serves recipe/ingredient/meal CRUD and frozen refresh without any foreign-module backend or SQL", async () => {
    const sql = vi.spyOn(contexts,"queryHouseholdDatabase"), foreign = vi.spyOn(loaders,"loadPlanningBackend");
    const pantry = vi.spyOn(loaders,"loadPantryBackend"), id = await login();
    const itemResponse = await ingredients.POST(await request(id,"/api/recipes/ingredients","POST",{name:"Rice",unit:"g"}));
    expect(itemResponse.status).toBe(201); const item = (await itemResponse.json()).ingredient;
    const created = await book.POST(await request(id,"/api/recipes","POST",recipeInput(item.id)));
    expect(created.status).toBe(201); expect(created.headers.get("cache-control")).toBe("private, no-store"); expect(created.headers.get("vary")).toBe("Cookie");
    const saved = (await created.json()).recipe;
    expect((await (await legacy.GET(await request(id,"/api/planning/recipes?search=Swiss"))).json()).recipes).toEqual([saved]);
    expect((await ingredient.GET(await request(id,`/api/recipes/ingredients/${item.id}`),params(item.id))).status).toBe(200);
    const planned = await meals.POST(await request(id,"/api/recipes/meals","POST",{recipe_id:saved.id,scheduled_on:"2026-11-09",target_servings:"5.5"}));
    expect(planned.status).toBe(201); const cooked = (await planned.json()).meal;
    expect(cooked).toMatchObject({targetServings:"5.5",recipeSnapshot:{recipeRevision:1,baseServings:"4",ingredients:[{quantity:"300.125"}]}});
    expect((await recipe.PATCH(await request(id,`/api/recipes/${saved.id}`,"PATCH",{expected_revision:1,title:"Changed recipe"}),params(saved.id))).status).toBe(200);
    expect((await (await meal.GET(await request(id,`/api/recipes/meals/${cooked.id}`),params(cooked.id))).json()).meal.recipeSnapshot.title).toBe(saved.title);
    expect((await refresh.POST(await request(id,`/api/recipes/meals/${cooked.id}/refresh-recipe`,"POST",{expected_revision:1,expected_recipe_revision:1}),params(cooked.id))).status).toBe(409);
    expect((await refresh.POST(await request(id,`/api/recipes/meals/${cooked.id}/refresh-recipe`,"POST",{expected_revision:1,expected_recipe_revision:2}),params(cooked.id))).status).toBe(200);
    expect((await meal.PATCH(await request(id,`/api/recipes/meals/${cooked.id}`,"PATCH",{expected_revision:2,scheduled_on:"2026-12-31",target_servings:"0.125"}),params(cooked.id))).status).toBe(200);
    expect((await meals.GET(await request(id,"/api/recipes/meals?from=2026-12-01&to=2026-12-31"))).status).toBe(200);
    expect((await recipe.PATCH(await request(id,`/api/recipes/${saved.id}`,"PATCH",{expected_revision:2,archived:true}),params(saved.id))).status).toBe(200);
    expect((await meals.POST(await request(id,"/api/recipes/meals","POST",{recipe_id:saved.id,scheduled_on:"2026-11-10",target_servings:"2"}))).status).toBe(409);
    expect((await meal.DELETE(await request(id,`/api/recipes/meals/${cooked.id}`,"DELETE",{expected_revision:3}),params(cooked.id))).status).toBe(200);
    expect((await meal.GET(await request(id,`/api/recipes/meals/${cooked.id}`),params(cooked.id))).status).toBe(404);
    expect(sql.mock.calls.length).toBeGreaterThan(15);
    for (const [context,owner,text] of sql.mock.calls) {
      expect(context.moduleId).toBe("recipes"); expect(owner).toBe("recipes");
      expect(text).not.toMatch(/\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:planning_|shopping_|items\b|pantry_|budget_|vehicle)/i);
    }
    expect(foreign).not.toHaveBeenCalled(); expect(pantry).not.toHaveBeenCalled();
    expect((await f.pool.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND (tablename LIKE 'planning_%' OR tablename LIKE 'shopping_%' OR tablename IN ('items','zones','pantry_standard_items'))")).rows).toEqual([]);
  });
  it("checks Recipes membership on old aliases with Planning disabled and excludes admins/foreign households", async () => {
    const a = await seed(), b = await seed(f.b), id = await login();
    expect((await (await legacy.GET(await request(id,"/api/planning/recipes"))).json()).recipes).toEqual([a.recipe]);
    expect((await recipe.GET(await request(id,`/api/recipes/${b.recipe.id}`),params(b.recipe.id))).status).toBe(404);
    expect((await book.POST(await request(id,"/api/recipes","POST",recipeInput(b.item.id)))).status).toBe(400);
    const denied = await login("planning-only",f.c);
    const backend = vi.spyOn(loaders,"loadRecipesBackend");
    expect((await legacy.GET(await request(denied,"/api/planning/recipes"))).status).toBe(404); expect(backend).not.toHaveBeenCalled();
    const admin = await login("admin"); expect((await book.GET(await request(admin,"/api/recipes"))).status).toBe(409);
    await expect(f.run(f.a,"recipes",recipes.fetchRecipes,"admin")).rejects.toThrow("Not found");
  });
  it("preserves precision, validation, CSRF, Origin and session-revision errors", async () => {
    const {item,recipe:saved} = await seed(), id = await login();
    for (const headers of [{"X-Monura-CSRF":""},{origin:"https://foreign.example.invalid"},{"sec-fetch-site":"cross-site"}] as Array<Record<string,string>>) {
      expect((await book.POST(await request(id,"/api/recipes","POST",recipeInput(item.id),headers))).status).toBe(403);
    }
    expect((await book.GET(await request(id,"/api/recipes","GET",undefined,{"X-Monura-Context":"stale"}))).status).toBe(409);
    for (const payload of [{...recipeInput(item.id),base_servings:"0.0001"},{...recipeInput(item.id),household_id:f.b}]) expect((await book.POST(await request(id,"/api/recipes","POST",payload))).status).toBe(400);
    for (const payload of [{recipe_id:saved.id,scheduled_on:"2026-02-30",target_servings:"2"},{recipe_id:saved.id,scheduled_on:"2026-11-09",target_servings:"1000.001"}]) expect((await meals.POST(await request(id,"/api/recipes/meals","POST",payload))).status).toBe(400);
    expect((await meals.GET(await request(id,"/api/recipes/meals?from=2026-11-09&to=2028-11-09"))).status).toBe(400);
  });
  it("keeps reads database-read-only and denies mutation escalation, escaped and forged contexts", async () => {
    await expect(run(context => recipes.createIngredient(context,{name:"Forbidden",unit:"pcs"}),f.a,{access:"read"})).rejects.toThrow("context");
    await expect(run(context => contexts.queryHouseholdDatabase(context,"recipes",`INSERT INTO recipes_ingredients(id,household_id,name,unit,dimension,created_at,updated_at) VALUES(gen_random_uuid(),$1,'Forbidden','pcs','count','x','x')`,[f.a]),f.a,{access:"read"})).rejects.toMatchObject({code:"25006"});
    let escaped!: contexts.HouseholdContext;
    await run(async context => { escaped = context; });
    await expect(recipes.fetchRecipes(escaped)).rejects.toThrow("context");
    await expect(recipes.fetchRecipes({...escaped,householdId:f.b} as contexts.HouseholdContext)).rejects.toThrow("context");
  });
  it("requires a completed handover and matching owning ledger before backend loading", async () => {
    const id = await login(), backend = vi.spyOn(loaders,"loadRecipesBackend");
    await f.pool.query("DELETE FROM monura_household_audit WHERE action='operator.recipes-handover.completed'");
    expect((await book.GET(await request(id,"/api/recipes"))).status).toBe(404); expect(backend).not.toHaveBeenCalled();
    expect((await f.pool.query("SELECT 1 FROM recipes_recipes")).rows).toEqual([]);
  });
  it("imports all 50 Swiss templates without shopping writes and preserves edited archived identities on repeat", async () => {
    const id = await login();
    const catalog = await starters.GET(await request(id,"/api/recipes/starter-recipes")); expect(catalog.status).toBe(200);
    const payload = {catalog_version:SWISS_STARTER_CATALOG.version,template_ids:SWISS_STARTER_CATALOG.recipes.map(row=>row.id),resolutions:[]};
    const imported = await starters.POST(await request(id,"/api/recipes/starter-recipes","POST",payload));
    expect(imported.status).toBe(200); const result = (await imported.json()).result; expect(result.added).toBe(50);
    await run(context => recipes.updateRecipe(context,result.recipeIds[0],{expected_revision:1,title:"Preserve this edit",archived:true}));
    expect((await (await starters.POST(await request(id,"/api/recipes/starter-recipes","POST",payload))).json()).result).toMatchObject({added:0,skipped:50});
    expect(await run(context=>recipes.getRecipe(context,result.recipeIds[0]))).toMatchObject({title:"Preserve this edit",archived:true,revision:2});
    expect((await f.pool.query("SELECT COUNT(*)::int AS count FROM recipes_starter_recipe_imports")).rows).toEqual([{count:50}]);
  });
  it("requires explicit same-name starter reuse with a fresh ingredient revision", async () => {
    const template = SWISS_STARTER_CATALOG.recipes[0], definition = SWISS_STARTER_CATALOG.ingredients.find(row=>row.id===template.ingredients[0].ingredientId)!;
    const existing = await run(context => recipes.createIngredient(context,{name:definition.name,unit:definition.unit})), id = await login();
    const base = {catalog_version:SWISS_STARTER_CATALOG.version,template_ids:[template.id],resolutions:[]};
    expect((await starters.POST(await request(id,"/api/recipes/starter-recipes","POST",base))).status).toBe(409);
    expect((await starters.POST(await request(id,"/api/recipes/starter-recipes","POST",{...base,resolutions:[{template_ingredient_id:definition.id,ingredient_id:existing.id,expected_revision:2}]}))).status).toBe(409);
    expect((await starters.POST(await request(id,"/api/recipes/starter-recipes","POST",{...base,resolutions:[{template_ingredient_id:definition.id,ingredient_id:existing.id,expected_revision:1}]}))).status).toBe(200);
  });
  it("previews without the write mutex and atomically confirms reviewed imports under its own owner", async () => {
    const id = await login();
    expect((await preview.POST(await request(id,"/api/recipes/import","POST",{url:"http://127.0.0.1/private"}))).status).toBe(400);
    const release = await blockMutex();
    vi.spyOn(fetcher,"fetchRecipePage").mockResolvedValue({sourceUrl:"https://example.org/r",html:'<script type="application/ld+json">{"@type":"Recipe","name":"Imported","recipeYield":"4 servings","recipeIngredient":["300 g Rice"],"recipeInstructions":"Cook"}</script>'});
    try { expect((await preview.POST(await request(id,"/api/recipes/import","POST",{url:"https://example.org/r"}))).status).toBe(200); }
    finally { await release(); }
    expect((await f.pool.query("SELECT * FROM recipes_recipes")).rows).toEqual([]);
    const payload = {reviewed:true,title:"Reviewed import",base_servings:"4",instructions:"Cook",source_url:"https://example.org/r",attribution:"Synthetic source",ingredients:[{name:"Rice",preferred_unit:"g",quantity:"300",unit:"g",note:"Original source line"}]};
    expect((await confirm.POST(await request(id,"/api/recipes/import/confirm","POST",{...payload,reviewed:false}))).status).toBe(400);
    expect((await confirm.POST(await request(id,"/api/recipes/import/confirm","POST",payload))).status).toBe(201);
  });
  it("aborts a real queued HTTP mutation, discards its client and never writes later", async () => {
    const id = await login(), controller = new AbortController(), release = await blockMutex();
    const logging = vi.spyOn(console,"error").mockImplementation(()=>{});
    const pending = ingredients.POST(await request(id,"/api/recipes/ingredients","POST",{name:"Cancelled",unit:"g"},{},controller.signal));
    try {
      await waitForMutex(); controller.abort();
      const response = await Promise.race([pending,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error("Aborted request stayed queued")),2000))]);
      expect(response.status).toBe(500);
      expect((await f.pool.query("SELECT * FROM recipes_ingredients WHERE name='Cancelled'")).rows).toEqual([]);
    } finally { await release(); logging.mockRestore(); }
    expect(await run(context=>recipes.createIngredient(context,{name:"After cancellation",unit:"g"}))).toMatchObject({name:"After cancellation"});
  });
  it("holds no authorization rows while waiting and rejects a grant revoked during the wait", async () => {
    const release = await blockMutex(), id = await login();
    const pending = ingredients.POST(await request(id,"/api/recipes/ingredients","POST",{name:"Revoked",unit:"g"}));
    try {
      await waitForMutex();
      await Promise.race([setHouseholdMembership({issuer:f.issuer,subject:"admin"},{householdId:f.a,identityId:f.identities.both,active:false,reason:"Synthetic revoke during mutex wait"}),new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error("Waiting writer retained authorization locks")),2000))]);
    } finally { await release(); }
    expect((await pending).status).toBe(404);
    expect((await f.pool.query("SELECT * FROM recipes_ingredients WHERE name='Revoked'")).rows).toEqual([]);
  });
  it("rolls back writes when the request aborts after a write and before commit", async () => {
    const controller = new AbortController(), ready = deferred(), release = deferred();
    const pending = run(async context => { await recipes.createIngredient(context,{name:"Rolled back",unit:"g"}); ready.resolve(); await release.promise; },f.a,{signal:controller.signal});
    await ready.promise; controller.abort(); release.resolve();
    await expect(pending).rejects.toMatchObject({name:"AbortError"});
    expect((await f.pool.query("SELECT * FROM recipes_ingredients WHERE name='Rolled back'")).rows).toEqual([]);
    expect(await run(context=>recipes.createIngredient(context,{name:"Clean next request",unit:"g"}))).toBeTruthy();
  });
  it("revalidates the captured server session after a queued household switch", async () => {
    const release = await blockMutex(), id = await login();
    const pending = ingredients.POST(await request(id,"/api/recipes/ingredients","POST",{name:"Stale household",unit:"g"}));
    try {
      await waitForMutex(); await selectSessionHousehold(id,f.b,(await getActiveSession(id)).session!.revision);
    } finally { await release(); }
    expect((await pending).status).toBe(409);
    expect((await f.pool.query("SELECT * FROM recipes_ingredients WHERE name='Stale household'")).rows).toEqual([]);
  });
});
