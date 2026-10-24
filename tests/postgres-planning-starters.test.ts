import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as planning from "@/lib/server/modules/planning/service";
import { SWISS_STARTER_CATALOG as catalog } from "@/lib/server/modules/planning/starter-service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { provisionHouseholdDatabaseRole, verifyHouseholdDatabaseRole } from "@/lib/server/households/database-role";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as route from "@/app/api/planning/starter-recipes/route";
import * as previewRoute from "@/app/api/planning/procurement-runs/[id]/preview/route";
import * as confirmRoute from "@/app/api/planning/procurement-runs/[id]/confirm/route";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const roesti = catalog.recipes.find(row => row.title === "Rösti mit Spiegelei")!;
const payload = (ids = [roesti.id], resolutions: unknown[] = []) => ({ catalog_version: catalog.version, template_ids: ids, resolutions });

describePg("Swiss starter import on real PostgreSQL with Planning only", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["planning"]); });
  beforeEach(async () => { sessions.splice(0).forEach(removeSession); await f.reset(); });
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const run = <T>(work: (context: HouseholdContext) => Promise<T>, household?: string) => f.run(household || f.a, "planning", work);
  const add = (data = payload(), household?: string) => run(context => planning.importStarterRecipes(context, data), household);
  const read = (household?: string) => run(context => planning.fetchStarterCatalog(context), household);
  async function login(subject = "both") {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: subject, displayName: "Synthetic", email: "test@example.invalid" }, { issuer: f.issuer, subject }, "nonce");
    sessions.push(id);
    if (subject !== "admin") await selectSessionHousehold(id, subject === "b-only" ? f.b : f.a, (await getActiveSession(id)).session!.revision);
    return id;
  }
  async function request(id: string, path: string, data?: unknown, headers = {}) {
    const session = (await getActiveSession(id)).session!, origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(`${origin}${path}`, { method: data === undefined ? "GET" : "POST", headers: { cookie: `monura_session=${id}`, origin, "Content-Type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...headers }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  }
  it("offers all 50 offline templates without seeding data or requiring Pantry", async () => {
    const result = await read();
    expect(result.recipes).toHaveLength(50); expect(result.imported).toEqual([]);
    expect(result.householdIngredients).toEqual([]);
    expect(await run(context => planning.fetchRecipes(context))).toEqual([]);
    expect(await run(context => planning.fetchShoppingLists(context))).toEqual([]);
    expect((await f.pool.query("SELECT to_regclass('pantry_standard_items') AS name")).rows[0].name).toBeNull();
  });
  it("imports all templates with shared ingredients and no shopping or plan effects", async () => {
    expect(await add(payload(catalog.recipes.map(row => row.id)))).toMatchObject({ added: 50, skipped: 0 });
    const result = await read();
    expect(result.imported).toHaveLength(50); expect(result.householdIngredients).toHaveLength(catalog.ingredients.length);
    expect(result.householdIngredients.every(row => row.pantryReferenceId === null)).toBe(true);
    expect(await run(context => planning.fetchRecipes(context))).toHaveLength(50);
    expect(await run(context => planning.fetchShoppingLists(context))).toEqual([]);
    expect(await run(context => planning.fetchPlannedMeals(context, "2026-10-19", "2026-10-25"))).toEqual([]);
  });
  it("serializes parallel and repeated imports, preserving edits, archive and original version", async () => {
    const results = await Promise.all([add(), add()]);
    expect(results.map(row => row.added).sort()).toEqual([0, 1]);
    const id = (await read()).imported[0].recipeId;
    const edited = await run(context => planning.updateRecipe(context, id, { expected_revision: 1, title: "Family version", archived: true, instructions: "Keep this." }));
    expect(await add()).toEqual({ added: 0, skipped: 1, recipeIds: [] });
    expect(await run(context => planning.getRecipe(context, id))).toEqual(edited);
    expect((await read()).imported[0].templateVersion).toBe(1);
    expect(await run(context => planning.fetchPlanningIngredients(context))).toHaveLength(roesti.ingredients.length);
  });
  it("never merges recipes by title and reuses saved ingredient identity after renaming", async () => {
    const first = await add();
    const recipe = (await run(context => planning.getRecipe(context, first.recipeIds[0])))!;
    const potato = (await read()).householdIngredients.find(row => row.name === "Kartoffeln")!;
    await run(context => planning.updatePlanningIngredient(context, potato.id, { expected_revision: 1, name: "Family potatoes" }));
    await run(context => planning.createRecipe(context, { title: catalog.recipes[0].title, base_servings: "1", ingredients: [{ ingredient_id: potato.id, quantity: "10", unit: "g", note: "" }] }));
    expect(await add(payload([catalog.recipes[0].id]))).toMatchObject({ added: 1 });
    expect((await run(context => planning.fetchRecipes(context))).filter(row => row.title === catalog.recipes[0].title)).toHaveLength(2);
    expect((await read()).householdIngredients.filter(row => row.name === "Family potatoes")).toHaveLength(1);
    expect(await run(context => planning.getRecipe(context, recipe.id))).toEqual(recipe);
  });
  it("requires explicit same-name reuse, validates revision/dimension and supports a new name", async () => {
    const existing = await run(context => planning.createPlanningIngredient(context, { name: "Kartoffeln", unit: "kg" }));
    const definition = catalog.ingredients.find(row => row.name === "Kartoffeln")!;
    await expect(add()).rejects.toThrow("Choose explicitly");
    expect((await read()).links).toEqual([]);
    await expect(add(payload([roesti.id], [{ template_ingredient_id: definition.id, ingredient_id: existing.id, expected_revision: 2 }]))).rejects.toThrow("changed");
    expect(await add(payload([roesti.id], [{ template_ingredient_id: definition.id, ingredient_id: existing.id, expected_revision: 1 }]))).toMatchObject({ added: 1 });
    expect((await read()).householdIngredients.find(row => row.id === existing.id)).toEqual(existing);
    const foreign = await run(context => planning.createPlanningIngredient(context, { name: "Kartoffeln", unit: "ml" }), f.b);
    await expect(add(payload([roesti.id], [{ template_ingredient_id: definition.id, ingredient_id: existing.id, expected_revision: 1 }]), f.b)).rejects.toThrow("Review");
    await expect(add(payload([roesti.id], [{ template_ingredient_id: definition.id, ingredient_id: foreign.id, expected_revision: 1 }]), f.b)).rejects.toThrow("incompatible");
    expect(await add(payload([roesti.id], [{ template_ingredient_id: definition.id, name: "Kartoffeln für Rösti" }]), f.b)).toMatchObject({ added: 1 });
    expect((await read(f.b)).householdIngredients.find(row => row.id === foreign.id)).toEqual(foreign);
  });
  it("rolls back ingredients, links and earlier recipes on a later write failure", async () => {
    await f.pool.query(`CREATE FUNCTION reject_starter() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.title='${roesti.title}' THEN RAISE EXCEPTION 'synthetic import failure'; END IF; RETURN NEW; END $$`);
    await f.pool.query("CREATE TRIGGER reject_starter BEFORE INSERT ON planning_recipes FOR EACH ROW EXECUTE FUNCTION reject_starter()");
    await expect(add(payload([catalog.recipes[0].id, roesti.id]))).rejects.toThrow("synthetic import failure");
    expect((await read()).imported).toEqual([]); expect((await read()).links).toEqual([]); expect((await read()).householdIngredients).toEqual([]);
    expect(await run(context => planning.fetchRecipes(context))).toEqual([]);
    await f.pool.query("DROP TRIGGER reject_starter ON planning_recipes");
    expect(await add()).toMatchObject({ added: 1 });
  });
  it("keeps households separate and enforces forced RLS and composite provenance references", async () => {
    const a = await add(), b = await add(payload(), f.b);
    expect(a.recipeIds[0]).not.toBe(b.recipeIds[0]);
    expect((await read()).imported.map(row => row.recipeId)).toEqual(a.recipeIds);
    expect((await read(f.b)).imported.map(row => row.recipeId)).toEqual(b.recipeIds);
    await expect(f.pool.query("INSERT INTO planning_starter_recipe_imports VALUES ($1,'forged',1,$2)", [f.a, b.recipeIds[0]])).rejects.toMatchObject({ code: "23503" });
    const ingredient = (await read(f.b)).householdIngredients[0];
    await expect(f.pool.query("INSERT INTO planning_starter_ingredient_links VALUES ($1,'forged',$2)", [f.a, ingredient.id])).rejects.toMatchObject({ code: "23503" });
    expect((await run(context => queryHouseholdDatabase(context, "planning", "DELETE FROM planning_starter_recipe_imports WHERE household_id=$1", [f.b]))).rowCount).toBe(0);
    await expect(run(context => queryHouseholdDatabase(context, "planning", "UPDATE planning_starter_ingredient_links SET household_id=$1", [f.b]))).rejects.toMatchObject({ code: "42501" });
  });
  it("rejects unknown templates, duplicate selections, unexpected fields and stale catalogs without effects", async () => {
    for (const data of [payload([]), payload([roesti.id, roesti.id]), payload(["unknown"]), { ...payload(), catalog_version: 0 }, { ...payload(), household_id: f.b }, payload([roesti.id], [{ template_ingredient_id: "unknown", name: "x" }])]) {
      await expect(add(data)).rejects.toThrow();
    }
    expect((await read()).householdIngredients).toEqual([]);
  });
  it("protects the actual HTTP import with session revision, CSRF, membership and private responses", async () => {
    const id = await login(), path = "/api/planning/starter-recipes";
    const response = await route.GET(await request(id, path)); expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store"); expect(response.headers.get("vary")).toBe("Cookie");
    expect((await route.POST(await request(id, path, payload(), { "X-Monura-CSRF": "bad" }))).status).toBe(403);
    expect((await route.POST(await request(id, path, payload(), { "X-Monura-Context": "stale" }))).status).toBe(409);
    const old = await request(id, path, payload());
    await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision);
    expect((await route.POST(old)).status).toBe(409);
    expect((await read()).imported).toEqual([]); expect((await read(f.b)).imported).toEqual([]);
    const success = await route.POST(await request(id, path, payload())); expect(success.status).toBe(200);
    expect((await read()).imported).toEqual([]); expect((await read(f.b)).imported).toHaveLength(1);
    const admin = await login("admin"); expect((await route.GET(await request(admin, path))).status).toBe(409);
    const bOnly = await login("b-only");
    await f.pool.query("DELETE FROM monura_household_modules WHERE household_id=$1", [f.b]);
    expect((await route.POST(await request(bOnly, path, payload()))).status).toBe(404);
  });
  it("preserves existing data and historical checksums through the additive migration, role provisioning and purge", async () => {
    const result = await add(), before = await run(context => planning.getRecipe(context, result.recipeIds[0]));
    const ledger = (await f.pool.query("SELECT * FROM monura_module_migrations WHERE module_id='planning' AND version<6 ORDER BY version")).rows;
    await f.pool.query("DROP TABLE planning_starter_recipe_imports,planning_starter_ingredient_links");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='planning' AND version=6");
    resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
    await provisionHouseholdDatabaseRole(["planning"]); await verifyHouseholdDatabaseRole(["planning"]);
    expect(await run(context => planning.getRecipe(context, result.recipeIds[0]))).toEqual(before);
    expect((await f.pool.query("SELECT * FROM monura_module_migrations WHERE module_id='planning' AND version<6 ORDER BY version")).rows).toEqual(ledger);
    expect(ledger.map(row => row.checksum)).toEqual(PLANNING_MIGRATIONS.slice(0, 5).map(row => row.checksum));
    process.env.MONURA_ENABLED_MODULES = "pantry";
    const plan = await planModuleDataPurge("planning"); await purgeModuleData("planning", plan.planHash);
    expect((await f.pool.query("SELECT id FROM monura_households")).rows).toHaveLength(3);
  });
  it("detects missing provenance RLS, composite ownership and version constraints", async () => {
    for (const [change, repair] of [
      ["ALTER TABLE planning_starter_recipe_imports NO FORCE ROW LEVEL SECURITY", "ALTER TABLE planning_starter_recipe_imports FORCE ROW LEVEL SECURITY"],
      ["ALTER TABLE planning_starter_recipe_imports DROP CONSTRAINT planning_starter_recipe_imports_household_id_recipe_id_fkey", "ALTER TABLE planning_starter_recipe_imports ADD FOREIGN KEY(household_id,recipe_id) REFERENCES planning_recipes(household_id,id) ON DELETE CASCADE"],
      ["ALTER TABLE planning_starter_recipe_imports DROP CONSTRAINT planning_starter_recipe_imports_template_version_check", "ALTER TABLE planning_starter_recipe_imports ADD CHECK(template_version>0)"]
    ]) {
      await f.pool.query(change); resetModuleDatabaseReadinessForTesting(); await expect(ensureDatabase(["planning"])).rejects.toThrow("Schema drift");
      await f.pool.query(repair); resetModuleDatabaseReadinessForTesting(); await ensureDatabase(["planning"]);
    }
  });
  it("plans an imported recipe for fractional servings and confirms exact quantities through the existing flow", async () => {
    // Catalog/import are Planning-only. The existing stock-preview extension
    // intentionally requires Pantry as well; enable it only for this final flow.
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    await ensureDatabase(["pantry", "planning"]);
    await f.pool.query("INSERT INTO monura_household_modules(household_id,module_id) VALUES ($1,'pantry')", [f.a]);
    await provisionHouseholdDatabaseRole(["pantry", "planning"]);
    const imported = await add();
    const meal = await run(context => planning.createPlannedMeal(context, { recipe_id: imported.recipeIds[0], scheduled_on: "2026-10-25", target_servings: "1.5" }));
    expect(meal!.recipeSnapshot.ingredients.find(row => row.ingredientName === "Eier")!.quantity).toBe("4"); // snapshot retains base amounts
    const list = await run(context => planning.createShoppingList(context, { name: "Swiss week", notes: "" }));
    const procurement = await run(context => planning.createProcurementRun(context, { start_on: "2026-10-25", end_on: "2026-10-25", shopping_list_id: list.id }));
    const id = await login(), path = `/api/planning/procurement-runs/${procurement.id}`;
    const params = { params: Promise.resolve({ id: procurement.id }) };
    const response = await previewRoute.POST(await request(id, `${path}/preview`, { expected_revision: 1 }), params);
    expect(response.status).toBe(201); const { preview } = await response.json();
    expect(preview.result.lines.find((row: { name: string }) => row.name === "Eier")).toMatchObject({ purchase: "2" });
    const confirmation = await confirmRoute.POST(await request(id, `${path}/confirm`, { preview_id: preview.id, expected_revision: preview.runRevision,
      acknowledgements: preview.result.requiredAcknowledgements, expiry_decisions: preview.decisions.expiryDecisions, purchase_decisions: preview.decisions.purchaseDecisions }), params);
    expect(confirmation.status).toBe(200);
    const saved = await run(context => planning.getShoppingList(context, list.id));
    expect(saved!.items.find(row => row.name === "Eier")).toMatchObject({ amount: "2", unit: "pcs", source: "recipe_run" });
    expect(saved!.items.find(row => row.name === "Kartoffeln")).toMatchObject({ amount: "375", unit: "g" });
    expect(await run(context => planning.getRecipe(context, imported.recipeIds[0]))).toMatchObject({ revision: 1, baseServings: "4" });
  });
});
