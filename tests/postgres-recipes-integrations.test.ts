import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { createSession, getActiveSession, removeSession, selectSessionHousehold, captureHouseholdSession } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as contexts from "@/lib/server/households/context";
import { withHouseholdCoordination, householdMutationKey, type HouseholdCoordinationLease } from "@/lib/server/households/coordination";
import { SWISS_STARTER_CATALOG } from "@/lib/server/modules/recipes/starter-service";
import * as recipes from "@/lib/server/modules/recipes/service";
import * as planning from "@/lib/server/modules/planning/service";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as loaders from "@/lib/server/module-backend-loader";
import * as links from "@/app/api/recipes/ingredients/[id]/pantry-link/route";
import * as stockRoute from "@/app/api/recipes/pantry-stock/route";
import * as meals from "@/app/api/recipes/meals/route";
import * as mealRoute from "@/app/api/recipes/meals/[id]/route";
import * as runRoute from "@/app/api/planning/procurement-runs/[id]/route";
import * as runs from "@/app/api/planning/procurement-runs/route";
import * as previewRoute from "@/app/api/planning/procurement-runs/[id]/preview/route";
import * as confirmRoute from "@/app/api/planning/procurement-runs/[id]/confirm/route";
import type { ProcurementPreview, ProcurementConfirmation } from "@/lib/types";

vi.mock("@/lib/modules", async importOriginal => (await import("./helpers/recipes-test-catalog")).recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>()));
const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin, params = (id: string) => ({ params: Promise.resolve({id}) });
function barrier() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return {promise,resolve}; }

suite("real separated Recipes/Planning/Pantry HTTP coordination", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(["recipes","planning","pantry"]); });
  beforeEach(async () => { vi.restoreAllMocks(); await f.reset(); });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const run = <T>(owner: "recipes" | "planning" | "pantry", work: (context: contexts.HouseholdContext) => Promise<T>, household = f.a) => f.run(household,owner,work);
  async function login(household = f.a, subject = "both") {
    const id = await createSession({access_token:"synthetic",expires_in:3600},{username:subject,displayName:"Synthetic",email:"synthetic@example.invalid"},{issuer:f.issuer,subject},"synthetic"); sessions.push(id);
    await selectSessionHousehold(id,household,(await getActiveSession(id)).session!.revision); return id;
  }
  async function request(id: string, path: string, method = "GET", data?: unknown, signal?: AbortSignal, overrides = {}) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(origin+path,{method,signal,headers:{cookie:`monura_session=${id}`,origin,"content-type":"application/json","X-Monura-Context":session.revision,"X-Monura-CSRF":session.csrfToken,...overrides},...(data === undefined ? {} : {body:JSON.stringify(data)})});
  }
  async function seed() {
    const id = await login();
    const ingredient = await run("recipes", context => recipes.createIngredient(context,{name:"Rice",unit:"g"}));
    const recipe = (await run("recipes",context => recipes.createRecipe(context,{title:"Rice bowl",base_servings:"2",ingredients:[{ingredient_id:ingredient.id,quantity:"300.125",unit:"g"}]})))!;
    const standard = await run("pantry",context => pantry.createStandardItem(context,{name:"Different name",unit:"g",category:"Pantry"}));
    await run("pantry",async context => { await pantry.createZone(context,{name:"Shelf"}); await pantry.createItem(context,{standard_item_id:standard.id,storage_zone:"Shelf",quantity:200,minimum_quantity:999}); });
    const list = await run("planning",context => planning.createShoppingList(context,{name:"Weekly",notes:"Preserved"}));
    const created = await meals.POST(await request(id,"/api/recipes/meals","POST",{recipe_id:recipe.id,scheduled_on:"2026-12-28",target_servings:"2"}));
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(201); const meal = (await created.json()).meal;
    const started = await runs.POST(await request(id,"/api/planning/procurement-runs","POST",{start_on:"2026-12-28",end_on:"2027-01-03",shopping_list_id:list.id}));
    expect(started.status,JSON.stringify(await started.clone().json())).toBe(201); const active = (await started.json()).run;
    const linked = await links.PUT(await request(id,`/api/recipes/ingredients/${ingredient.id}/pantry-link`,"PUT",{expected_revision:1,standard_item_id:standard.id,reference_id:standard.referenceId}),params(ingredient.id));
    expect(linked.status,JSON.stringify(await linked.clone().json())).toBe(200);
    return {id,ingredient,recipe,standard,list,meal,active};
  }
  async function preview(s: Awaited<ReturnType<typeof seed>>) {
    const response = await previewRoute.POST(await request(s.id,`/api/planning/procurement-runs/${s.active.id}/preview`,"POST",{expected_revision:s.active.revision}),params(s.active.id));
    expect(response.status,JSON.stringify(await response.clone().json())).toBe(201); return (await response.json()).preview as ProcurementPreview;
  }
  const payload = (p: ProcurementPreview) => ({preview_id:p.id,expected_revision:p.runRevision,acknowledgements:p.result.requiredAcknowledgements,expiry_decisions:p.decisions.expiryDecisions,purchase_decisions:p.decisions.purchaseDecisions});
  const confirm = async (s: Awaited<ReturnType<typeof seed>>, p: ProcurementPreview, signal?: AbortSignal) => confirmRoute.POST(await request(s.id,`/api/planning/procurement-runs/${s.active.id}/confirm`,"POST",payload(p),signal),params(s.active.id));
  async function waitForMutex() { await expect.poll(async () => (await f.admin.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='advisory'",[f.schema])).rows.length,{timeout:3000,interval:20}).toBeGreaterThan(0); }
  function afterRecipesRead() {
    const entered = barrier(), release = barrier(), original = contexts.withHouseholdTransaction;
    let stopped = false;
    vi.spyOn(contexts,"withHouseholdTransaction").mockImplementation(async (...args: Parameters<typeof original>) => {
      const result = await original(...args);
      if (!stopped && args[1] === "recipes" && args[4]?.coordination && args[4].access === "read") { stopped = true; entered.resolve(); await release.promise; }
      return result;
    });
    return {entered,release};
  }

  it("uses only own tables, explicit stable identities and atomic/idempotent confirmation", async () => {
    const s = await seed();
    expect((await f.pool.query("SELECT to_regclass('planning_meals') AS old")).rows[0].old).toBeNull();
    const traced: {owner:string;sql:string}[] = [], original = contexts.queryHouseholdDatabase;
    vi.spyOn(contexts,"queryHouseholdDatabase").mockImplementation((...args) => { traced.push({owner:args[1],sql:args[2]}); return original(...args); });
    await run("planning",context => planning.createShoppingListItem(context,s.list.id,{name:"Manual keep",amount:"2",unit:"bags"}));
    const p = await preview(s); expect(p.result.blocked).toBe(false); expect(p.result.lines[0].purchase).toBe("100.125");
    const response = await confirm(s,p); expect(response.status,JSON.stringify(await response.clone().json())).toBe(200);
    const receipt = (await response.json()).confirmation as ProcurementConfirmation;
    expect(receipt.createdItemIds).toHaveLength(1); expect(receipt.runRevision).toBe(2);
    const replay = await confirm(s,p); expect(replay.status).toBe(200); expect((await replay.json()).confirmation).toEqual(receipt);
    const list = await run("planning",context => planning.getShoppingList(context,s.list.id)); expect(list!.items.map(row => row.name).sort()).toEqual(["Manual keep","Rice"]);
    expect(traced.some(row => row.owner === "planning" && /\b(recipes_|planning_meals|planning_ingredients|items\b|pantry_standard_items)/.test(row.sql))).toBe(false);
    expect(traced.some(row => row.owner === "recipes" && /\b(shopping_|planning_|pantry_standard_items|FROM items)/.test(row.sql))).toBe(false);
  });

  it("confirms a Swiss imported snapshot at fractional servings with final count rounding", async () => {
    const template = SWISS_STARTER_CATALOG.recipes.find(row => row.title === "Rösti mit Spiegelei")!, id = await login();
    const imported = await run("recipes",context => recipes.importStarterRecipes(context,{catalog_version:1,template_ids:[template.id],resolutions:[]}));
    const saved = (await (await meals.POST(await request(id,"/api/recipes/meals","POST",{recipe_id:imported.recipeIds[0],scheduled_on:"2026-12-28",target_servings:"1.5"}))).json()).meal;
    expect(saved.recipeSnapshot.ingredients.find((row: {ingredientName:string}) => row.ingredientName === "Eier").quantity).toBe("4");
    const list = await run("planning",context => planning.createShoppingList(context,{name:"Swiss week"}));
    const started = (await (await runs.POST(await request(id,"/api/planning/procurement-runs","POST",{start_on:"2026-12-28",end_on:"2026-12-28",shopping_list_id:list.id}))).json()).run;
    const response = await previewRoute.POST(await request(id,"/api/planning/x","POST",{expected_revision:1}),params(started.id));
    expect(response.status).toBe(201); const p = (await response.json()).preview;
    const confirmed = await confirmRoute.POST(await request(id,"/api/planning/x","POST",payload(p)),params(started.id)); expect(confirmed.status).toBe(200);
    const items = (await run("planning",context => planning.getShoppingList(context,list.id)))!.items;
    expect(items.find(row => row.name === "Eier")).toMatchObject({amount:"2",unit:"pcs",source:"recipe_run"});
    expect(items.find(row => row.name === "Kartoffeln")).toMatchObject({amount:"375",unit:"g"});
  });

  it("rejects a stale or reused numeric Pantry identity and never derives a link from names", async () => {
    const s = await seed();
    const response = await links.PUT(await request(s.id,"/api/recipes/ingredients/x/pantry-link","PUT",{expected_revision:2,standard_item_id:s.standard.id,reference_id:f.b}),params(s.ingredient.id));
    expect(response.status).toBe(409);
    const foreign = await f.run(f.b,"recipes",context => recipes.createIngredient(context,{name:"Rice",unit:"g"}));
    expect((await links.PUT(await request(s.id,"/api/recipes/ingredients/x/pantry-link","PUT",{expected_revision:1,standard_item_id:s.standard.id,reference_id:s.standard.referenceId}),params(foreign.id))).status).toBe(404);
    expect((await stockRoute.GET(await request(s.id,"/api/recipes/pantry-stock?scheduled_on=2026-12-28"))).status).toBe(200);
  });

  it.each(["recipes","planning","pantry"] as const)("denies missing %s before any integration backend is loaded", async missing => {
    const s = await seed(); await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id=$2",[f.a,missing]);
    const spies = [vi.spyOn(loaders,"loadRecipesBackend"),vi.spyOn(loaders,"loadPlanningBackend"),vi.spyOn(loaders,"loadPantryBackend")];
    const response = await previewRoute.POST(await request(s.id,"/api/planning/procurement-runs/x/preview","POST",{expected_revision:1}),params(s.active.id));
    expect(response.status).toBe(404); for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it.each(["meal","link","list"] as const)("rejects a preview after an independent %s change without changing the list", async kind => {
    const s = await seed(), p = await preview(s);
    if (kind === "meal") expect((await mealRoute.PATCH(await request(s.id,"/api/recipes/meals/x","PATCH",{expected_revision:1,target_servings:"4"}),params(s.meal.id))).status).toBe(200);
    if (kind === "link") expect((await links.DELETE(await request(s.id,"/api/recipes/ingredients/x/pantry-link","DELETE",{expected_revision:2}),params(s.ingredient.id))).status).toBe(200);
    if (kind === "list") await run("planning",context => planning.updateShoppingList(context,s.list.id,{name:"Changed list"}));
    expect((await confirm(s,p)).status).toBe(409);
    expect((await f.pool.query("SELECT id FROM shopping_list_items WHERE source='recipe_run'")).rows).toEqual([]);
  });

  it.each(["meal","link","list"] as const)("serializes a parallel %s write through all owner steps and permits another household", async kind => {
    const s = await seed(), p = await preview(s), pause = afterRecipesRead();
    const confirming = confirm(s,p); await pause.entered.promise;
    const editing = kind === "meal"
      ? request(s.id,"/api/recipes/meals/x","PATCH",{expected_revision:1,target_servings:"4"}).then(req => mealRoute.PATCH(req,params(s.meal.id)))
      : kind === "link"
        ? request(s.id,"/api/recipes/ingredients/x/pantry-link","DELETE",{expected_revision:2}).then(req => links.DELETE(req,params(s.ingredient.id)))
        : run("planning",context => planning.updateShoppingList(context,s.list.id,{name:"Updated list"}));
    await waitForMutex();
    await f.run(f.b,"recipes",context => recipes.createIngredient(context,{name:"Independent B",unit:"g"}));
    pause.release.resolve(); expect((await confirming).status).toBe(200); const changed = await editing;
    if (changed instanceof Response) expect(changed.status).toBe(200);
    expect((await f.pool.query("SELECT confirmation FROM planning_procurement_previews WHERE id=$1",[p.id])).rows[0].confirmation).not.toBeNull();
  });

  it("revalidates module revocation between owner commits and leaves no partial confirmation", async () => {
    const s = await seed(), p = await preview(s), pause = afterRecipesRead();
    const pending = confirm(s,p); await pause.entered.promise;
    try { await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id='pantry'",[f.a]); }
    finally { pause.release.resolve(); }
    expect((await pending).status).toBe(404);
    expect((await f.pool.query("SELECT id FROM shopping_list_items WHERE source='recipe_run'")).rows).toEqual([]);
  });

  it("does not hold Core authorization locks while a confirmation waits for the shared mutex", async () => {
    const s = await seed(), p = await preview(s), blocker = await f.pool.connect();
    try {
      await blocker.query("BEGIN"); await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[householdMutationKey(f.a)]);
      const pending = confirm(s,p); await waitForMutex();
      await f.pool.query("UPDATE monura_household_memberships SET is_active=false WHERE household_id=$1 AND identity_id=$2",[f.a,f.identities.both]);
      await blocker.query("ROLLBACK"); expect((await pending).status).toBe(409);
      expect((await f.pool.query("SELECT id FROM shopping_list_items WHERE source='recipe_run'")).rows).toEqual([]);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it("avoids the revocation cycle with a queued ordinary Planning writer between owner steps", async () => {
    const s = await seed(), p = await preview(s), pause = afterRecipesRead();
    const confirming = confirm(s,p); await pause.entered.promise;
    const editing = run("planning",context => planning.updateShoppingList(context,s.list.id,{name:"Must not commit"})).then(value => ({value,error:null}),error => ({value:null,error}));
    await waitForMutex();
    const admin = await f.pool.connect();
    try {
      await admin.query("BEGIN"); await admin.query("SET LOCAL lock_timeout='500ms'");
      await admin.query("UPDATE monura_household_memberships SET is_active=false WHERE household_id=$1 AND identity_id=$2",[f.a,f.identities.both]);
      await admin.query("COMMIT");
    } finally { await admin.query("ROLLBACK"); admin.release(); pause.release.resolve(); }
    expect((await confirming).status).toBe(409); expect((await editing).error).toBeInstanceOf(Error);
    expect((await f.pool.query("SELECT name FROM shopping_lists WHERE id=$1",[s.list.id])).rows[0].name).toBe("Weekly");
    expect((await f.pool.query("SELECT id FROM shopping_list_items")).rows).toEqual([]);
  });

  it("cancels an advisory wait without any late write and releases the exact connection", async () => {
    const s = await seed(), p = await preview(s), blocker = await f.pool.connect(), abort = new AbortController();
    try {
      await blocker.query("BEGIN"); await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[householdMutationKey(f.a)]);
      const pending = confirm(s,p,abort.signal); await waitForMutex(); abort.abort();
      expect((await pending).status).toBe(500); await blocker.query("ROLLBACK");
      expect((await f.pool.query("SELECT id FROM shopping_list_items WHERE source='recipe_run'")).rows).toEqual([]);
      expect((await confirm(s,p)).status).toBe(200);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it("rejects forged, escaped and cross-flow leases and owner proofs", async () => {
    const s = await seed(), session = captureHouseholdSession(s.id,(await getActiveSession(s.id)).session!.revision);
    await expect(contexts.withHouseholdTransaction(session,"recipes",session.revision,async () => undefined,{coordination:{} as HouseholdCoordinationLease})).rejects.toThrow("context");
    let escaped!: HouseholdCoordinationLease, proof!: Awaited<ReturnType<typeof planning.readCoordinatedProcurementInput>>;
    await withHouseholdCoordination(session,"recipes-procurement",async lease => {
      escaped = lease; proof = await contexts.withHouseholdTransaction(session,"planning",session.revision,context => planning.readCoordinatedProcurementInput(context,s.active.id),{coordination:lease,access:"read"});
      await expect(contexts.withHouseholdTransaction(session,"recipes",session.revision,context => recipes.readRecipesProcurementSource(context,JSON.parse(JSON.stringify(proof))),{coordination:lease,access:"read"})).rejects.toThrow("context");
    });
    await expect(contexts.withHouseholdTransaction(session,"recipes",session.revision,async () => undefined,{coordination:escaped})).rejects.toThrow("context");
    await withHouseholdCoordination(session,"recipes-procurement",async lease => {
      await expect(contexts.withHouseholdTransaction(session,"recipes",session.revision,context => recipes.readRecipesProcurementSource(context,proof!),{coordination:lease,access:"read"})).rejects.toThrow("context");
    });
  });

  it("rolls back list, run and receipt when cancellation arrives after the final SQL writes", async () => {
    const s = await seed(), p = await preview(s), abort = new AbortController();
    vi.spyOn(loaders,"loadPlanningBackend").mockResolvedValue({ ...planning, confirmCoordinatedProcurementPreview: async (...args) => {
      const receipt = await planning.confirmCoordinatedProcurementPreview(...args); abort.abort(); return receipt;
    } });
    expect((await confirm(s,p,abort.signal)).status).toBe(500); vi.restoreAllMocks();
    await expect.poll(async () => (await f.pool.query("SELECT id FROM shopping_list_items WHERE source='recipe_run'")).rows.length).toBe(0);
    expect((await f.pool.query("SELECT revision FROM planning_procurement_runs WHERE id=$1",[s.active.id])).rows[0].revision).toBe(1);
    expect((await f.pool.query("SELECT confirmation FROM planning_procurement_previews WHERE id=$1",[p.id])).rows[0].confirmation).toBeNull();
    expect((await confirm(s,p)).status).toBe(200);
  });

  it("rejects a server household switch between source steps without retargeting the write", async () => {
    const s = await seed(), p = await preview(s), pause = afterRecipesRead();
    const pending = confirm(s,p); await pause.entered.promise;
    try { await selectSessionHousehold(s.id,f.b,(await getActiveSession(s.id)).session!.revision); }
    finally { pause.release.resolve(); }
    expect((await pending).status).toBe(409);
    expect((await f.pool.query("SELECT id FROM shopping_list_items")).rows).toEqual([]);
  });

  it("bounds the actual PostgreSQL mutex wait and leaves the saved preview unconfirmed", async () => {
    const s = await seed(), p = await preview(s), blocker = await f.pool.connect();
    try {
      await blocker.query("BEGIN"); await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[householdMutationKey(f.a)]);
      const pending = confirm(s,p); await waitForMutex(); expect((await pending).status).toBe(409);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
    expect((await f.pool.query("SELECT confirmation FROM planning_procurement_previews WHERE id=$1",[p.id])).rows[0].confirmation).toBeNull();
  });

  it("edits run dates through separate Recipes count and Planning write contexts", async () => {
    const s = await seed();
    const response = await runRoute.PATCH(await request(s.id,"/api/planning/procurement-runs/x","PATCH",{expected_revision:1,end_on:"2027-01-10"}),params(s.active.id.toUpperCase()));
    expect(response.status).toBe(200); expect((await response.json()).run).toMatchObject({revision:2,endOn:"2027-01-10"});
    expect((await runRoute.PATCH(await request(s.id,"/api/planning/procurement-runs/x","PATCH",{expected_revision:1,end_on:"2027-01-17"}),params(s.active.id))).status).toBe(409);
  });

  it("enforces the active run's 1000-meal limit inside the Recipes owner", async () => {
    const s = await seed();
    await f.pool.query(`INSERT INTO recipes_meals (id,household_id,recipe_id,scheduled_on,target_servings,recipe_revision,title,base_servings,instructions,source_url,created_at,updated_at)
      SELECT gen_random_uuid(),m.household_id,m.recipe_id,m.scheduled_on,m.target_servings,m.recipe_revision,m.title,m.base_servings,m.instructions,m.source_url,m.created_at,m.updated_at
      FROM recipes_meals m CROSS JOIN generate_series(1,999) WHERE m.id=$1`,[s.meal.id]);
    const response = await meals.POST(await request(s.id,"/api/recipes/meals","POST",{recipe_id:s.recipe.id,scheduled_on:"2026-12-28",target_servings:"2"}));
    expect(response.status).toBe(400); expect(await response.text()).toContain("1000 meals");
    expect(Number((await f.pool.query("SELECT count(*) FROM recipes_meals")).rows[0].count)).toBe(1000);
  });

  it("keeps Recipes/Pantry usable without Planning and Planning history usable without Recipes", async () => {
    const s = await seed();
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id='planning'",[f.a]);
    const backend = vi.spyOn(loaders,"loadPlanningBackend");
    expect((await stockRoute.GET(await request(s.id,"/api/recipes/pantry-stock?scheduled_on=2026-12-28"))).status).toBe(200);
    expect((await meals.POST(await request(s.id,"/api/recipes/meals","POST",{recipe_id:s.recipe.id,scheduled_on:"2026-12-29",target_servings:"1"}))).status).toBe(201);
    expect(backend).not.toHaveBeenCalled();
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=(module_id='planning') WHERE household_id=$1",[f.a]);
    expect((await runs.GET(await request(s.id,"/api/planning/procurement-runs"))).status).toBe(200);
    expect((await f.run(f.a,"planning",context => planning.fetchShoppingLists(context)))).toHaveLength(1);
    expect((await meals.GET(await request(s.id,"/api/recipes/meals?from=2026-12-28&to=2027-01-03"))).status).toBe(404);
  });
});
