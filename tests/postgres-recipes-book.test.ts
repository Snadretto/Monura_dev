import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as planning from "@/lib/server/modules/recipes/service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as ingredientsRoute from "@/app/api/planning/ingredients/route";
import * as ingredientRoute from "@/app/api/planning/ingredients/[id]/route";
import * as recipesRoute from "@/app/api/planning/recipes/route";
import * as recipeRoute from "@/app/api/planning/recipes/[id]/route";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";

// Only the deferred release-readiness bit is mocked. DB, RLS, auth and HTTP are real.
vi.mock("@/lib/modules", async importOriginal => {
  const { recipesTestCatalog } = await import("./helpers/recipes-test-catalog");
  return recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>());
});

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

describeWithPostgres("household recipe book on PostgreSQL without Pantry", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(); });
  beforeEach(async () => { for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterAll(async () => { for (const id of sessions) removeSession(id); await f?.close(); });
  const run = <T>(work: (context: HouseholdContext) => Promise<T>, household?: string) => f.run(household ?? f.a, "recipes", work);
  const payload = (ingredientId: string) => ({ title: "Rice bowl", base_servings: "2", instructions: "Cook slowly.",
    source_url: "https://recipes.example.invalid/rice", ingredients: [{ ingredient_id: ingredientId, quantity: "300", unit: "g", note: "Rinse" }] });
  async function seed(household?: string) {
    return run(async context => {
      const ingredient = await planning.createIngredient(context, { name: "Rice", unit: "g" });
      const recipe = await planning.createRecipe(context, payload(ingredient.id));
      return { ingredient, recipe };
    }, household);
  }
  async function login() {
    const id = await createSession({ access_token: "synthetic-access", expires_in: 3600 },
      { username: "both", displayName: "Synthetic member", email: "member@example.invalid" }, { issuer: f.issuer, subject: "both" }, "synthetic-nonce");
    sessions.push(id);
    await selectSessionHousehold(id, f.a, (await getActiveSession(id)).session!.revision);
    return id;
  }
  async function request(id: string, path: string, method = "GET", payload?: unknown, overrides: Record<string, string> = {}) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(`${origin}${path}`, { method, headers: { cookie: `monura_session=${id}`, origin,
      "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...overrides },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  }

  it("creates, searches, revises and deletes reusable ingredients within the household", async () => {
    const first = await run(context => planning.createIngredient(context, { name: " Rice ", unit: " KG " }));
    expect(first).toMatchObject({ name: "Rice", unit: "kg", revision: 1, pantryStandardItemId: null, pantryReferenceId: null });
    expect(first).not.toHaveProperty("householdId");
    expect((await run(context => planning.fetchIngredients(context, "RICE"))).map(row => row.id)).toEqual([first.id]);
    await expect(run(context => planning.createIngredient(context, { name: "rice", unit: "g" }))).rejects.toThrow("already exists");
    const foreign = await run(context => planning.createIngredient(context, { name: "Rice", unit: "g" }), f.b);
    expect(await run(context => planning.getIngredient(context, foreign.id))).toBeNull();
    const updated = await run(context => planning.updateIngredient(context, first.id, { expected_revision: 1, name: "Brown rice", unit: "g" }));
    expect(updated).toMatchObject({ revision: 2, name: "Brown rice", unit: "g" });
    await expect(run(context => planning.deleteIngredient(context, first.id, { expected_revision: 1 }))).rejects.toThrow("changed");
    expect(await run(context => planning.updateIngredient(context, first.id, { expected_revision: 2, unit: "ml" })))
      .toMatchObject({ revision: 3, unit: "ml" });
    expect(await run(context => planning.deleteIngredient(context, first.id, { expected_revision: 3 }))).toBe(true);
    expect(await run(context => planning.getIngredient(context, first.id))).toBeNull();
    expect(await run(context => planning.getIngredient(context, foreign.id), f.b)).toEqual(foreign);
  });

  it("preserves ordered measured and note ingredients with decimal-string DTOs", async () => {
    const rice = await run(context => planning.createIngredient(context, { name: "Rice", unit: "kg" }));
    const salt = await run(context => planning.createIngredient(context, { name: "Salt", unit: "g" }));
    const recipe = await run(context => planning.createRecipe(context, { ...payload(rice.id), base_servings: "2.500", ingredients: [
      { ingredient_id: salt.id, quantity: null, unit: null, note: "to taste" },
      { ingredient_id: rice.id, quantity: "300.000", unit: "g", note: "Rinse" },
      { ingredient_id: rice.id, quantity: "0.125", unit: "kg", note: "Extra" }
    ] }));
    expect(recipe).toMatchObject({ baseServings: "2.5", revision: 1, archived: false, ingredients: [
      { ingredientId: salt.id, ingredientName: "Salt", quantity: null, unit: null, note: "to taste" },
      { ingredientId: rice.id, quantity: "300", unit: "g" }, { ingredientId: rice.id, quantity: "0.125", unit: "kg" }
    ] });
    expect(await f.run(f.a, "recipes", context => planning.getRecipe(context, recipe.id), "both", { access: "read" })).toEqual(recipe);
    expect(await run(context => planning.fetchRecipes(context, { search: "salt" }))).toEqual([recipe]);
    expect(await run(context => planning.fetchRecipes(context, { search: "bowl" }))).toEqual([recipe]);
    expect(await run(context => planning.fetchRecipes(context, { search: "%" }))).toEqual([]);
  });

  it("preserves revision snapshots across ingredient edits, recipe changes and archiving", async () => {
    const { ingredient, recipe } = await seed();
    const snapshot = await run(context => planning.getRecipeSnapshot(context, recipe.id));
    expect(snapshot).toMatchObject({ schemaVersion: 1, recipeId: recipe.id, recipeRevision: 1, ingredients: [{ ingredientName: "Rice", quantity: "300" }] });
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot!.ingredients[0])).toBe(true);
    await run(context => planning.updateIngredient(context, ingredient.id, { expected_revision: 1, name: "Brown rice", unit: "kg" }));
    expect(await f.run(f.a, "recipes", context => planning.getRecipe(context, recipe.id), "both", { access: "read" })).toEqual(recipe);
    const changed = await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "New bowl", source_url: null,
      ingredients: [{ ingredient_id: ingredient.id, quantity: "0.5", unit: "kg", note: "" }] }));
    expect(changed).toMatchObject({ revision: 2, title: "New bowl", sourceUrl: null, ingredients: [{ ingredientName: "Brown rice", quantity: "0.5" }] });
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 2, archived: true }));
    expect(await run(context => planning.fetchRecipes(context))).toEqual([]);
    expect((await run(context => planning.fetchRecipes(context, { archived: "true" })))[0]).toMatchObject({ archived: true, revision: 3 });
    expect((await run(context => planning.fetchRecipes(context, { archived: "all" })))).toHaveLength(1);
    expect(snapshot!.ingredients[0].quantity).toBe("300");
    expect(snapshot!.title).toBe("Rice bowl");
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 3, archived: false }));
    expect(await run(context => planning.fetchRecipes(context))).toHaveLength(1);
  });

  it("rejects foreign IDs and invalid units before mutating a recipe", async () => {
    const a = await seed(), b = await seed(f.b);
    await expect(run(context => planning.createRecipe(context, payload(b.ingredient.id)))).rejects.toThrow("existing ingredient");
    await expect(run(context => planning.updateRecipe(context, a.recipe.id, { expected_revision: 1,
      ingredients: [{ ingredient_id: a.ingredient.id, quantity: "100", unit: "ml" }] }))).rejects.toThrow("dimension");
    await expect(run(context => planning.updateRecipe(context, a.recipe.id, { expected_revision: 1,
      ingredients: [{ ingredient_id: b.ingredient.id, quantity: "100", unit: "g" }] }))).rejects.toThrow();
    expect(await run(context => planning.getRecipe(context, a.recipe.id))).toEqual(a.recipe);
    expect(await run(context => planning.getRecipe(context, b.recipe.id))).toBeNull();
    expect(await run(context => planning.updateRecipe(context, b.recipe.id, { expected_revision: 1, title: "Foreign" }))).toBeNull();
    expect(await run(context => planning.updateIngredient(context, b.ingredient.id, { expected_revision: 1, name: "Foreign" }))).toBeNull();
    expect(await run(context => planning.deleteIngredient(context, b.ingredient.id, { expected_revision: 1 }))).toBe(false);
    expect(await run(context => planning.getRecipe(context, b.recipe.id), f.b)).toEqual(b.recipe);
  });

  it("blocks referenced ingredient deletion and dimension changes, including for archived recipes", async () => {
    const { ingredient, recipe } = await seed();
    await run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, archived: true }));
    await expect(run(context => planning.deleteIngredient(context, ingredient.id, { expected_revision: 1 }))).rejects.toThrow("used by recipes");
    await expect(run(context => planning.updateIngredient(context, ingredient.id, { expected_revision: 1, unit: "ml" }))).rejects.toThrow("different dimension");
    expect(await run(context => planning.updateIngredient(context, ingredient.id, { expected_revision: 1, unit: "kg" })))
      .toMatchObject({ unit: "kg", revision: 2 });
    await expect(f.pool.query("UPDATE recipes_ingredients SET dimension='volume', unit='ml' WHERE id=$1", [ingredient.id]))
      .rejects.toMatchObject({ code: "23503" });
  });

  it("enforces forced RLS and composite ingredient/recipe ownership even for privileged SQL", async () => {
    const a = await seed(), b = await seed(f.b);
    expect((await run(context => queryHouseholdDatabase(context, "recipes", "SELECT id FROM recipes_recipes"))).rows).toEqual([{ id: a.recipe.id }]);
    expect((await run(context => queryHouseholdDatabase(context, "recipes", "UPDATE recipes_recipes SET title='Foreign' WHERE id=$1", [b.recipe.id]))).rowCount).toBe(0);
    await expect(run(context => queryHouseholdDatabase(context, "recipes", "UPDATE recipes_recipes SET household_id=$1 WHERE id=$2", [f.b, a.recipe.id])))
      .rejects.toMatchObject({ code: "42501" });
    for (const [recipeId, ingredientId] of [[a.recipe.id, b.ingredient.id], [b.recipe.id, a.ingredient.id]]) {
      await expect(f.pool.query(`INSERT INTO recipes_recipe_ingredients
        (id,household_id,recipe_id,ingredient_id,dimension,ingredient_name,sort_order,quantity,unit,note)
        VALUES ($1,$2,$3,$4,'mass','Forged',1,1,'g','')`, [randomUUID(), f.a, recipeId, ingredientId])).rejects.toMatchObject({ code: "23503" });
    }
    for (const sql of ["quantity=0", "quantity=1000000.001", "unit='ml'", "quantity=NULL, unit=NULL, note='' "]) {
      await expect(f.pool.query(`UPDATE recipes_recipe_ingredients SET ${sql} WHERE recipe_id=$1`, [a.recipe.id])).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("serializes parallel revision updates so one writer wins and one conflicts", async () => {
    const { recipe, ingredient } = await seed();
    const results = await Promise.allSettled(["First", "Second"].map(title => run(context => planning.updateRecipe(context, recipe.id, { expected_revision: 1, title }))));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    expect((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason.name).toBe("PlanningConflictError");
    expect(await run(context => planning.getRecipe(context, recipe.id))).toMatchObject({ revision: 2, ingredients: recipe.ingredients });
    const names = await Promise.allSettled(["Brown rice", "White rice"].map(name => run(context => planning.updateIngredient(context, ingredient.id, { expected_revision: 1, name }))));
    expect(names.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });

  it("rolls back recipe headers and replaced rows after a later ingredient write fails", async () => {
    const { ingredient, recipe } = await seed();
    await f.pool.query(`CREATE FUNCTION reject_recipe_line() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.note='synthetic failure' THEN RAISE EXCEPTION 'synthetic line failure'; END IF; RETURN NEW; END $$`);
    await expect(run(async context => {
      // Inject the database fault after the real schema/admission verification.
      await f.pool.query("CREATE TRIGGER reject_recipe_line BEFORE INSERT ON recipes_recipe_ingredients FOR EACH ROW EXECUTE FUNCTION reject_recipe_line()");
      return planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "Must roll back", ingredients: [
      { ingredient_id: ingredient.id, quantity: "1", unit: "g", note: "First new line" },
      { ingredient_id: ingredient.id, quantity: "2", unit: "g", note: "synthetic failure" }
    ] }); })).rejects.toThrow("synthetic line failure");
    await f.pool.query("DROP TRIGGER reject_recipe_line ON recipes_recipe_ingredients");
    expect(await f.run(f.a, "recipes", context => planning.getRecipe(context, recipe.id), "both", { access: "read" })).toEqual(recipe);
  });

  it("reads a consistent complete revision while another transaction replaces recipe rows", async () => {
    const { recipe, ingredient } = await seed();
    const ready = deferred(), release = deferred();
    const write = run(async context => {
      await planning.updateRecipe(context, recipe.id, { expected_revision: 1, title: "New revision", ingredients: [
        { ingredient_id: ingredient.id, quantity: "500", unit: "g", note: "New row" }
      ] });
      ready.resolve(); await release.promise;
    });
    try { await ready.promise; expect(await f.run(f.a, "recipes", context => planning.getRecipe(context, recipe.id), "both", { access: "read" })).toEqual(recipe); }
    finally { release.resolve(); await write; }
    expect(await run(context => planning.getRecipe(context, recipe.id))).toMatchObject({ revision: 2, title: "New revision", ingredients: [{ quantity: "500" }] });
  });

  it("serves the real HTTP CRUD/archive flow privately and rejects stale or foreign IDs", async () => {
    const id = await login();
    const created = await ingredientsRoute.POST(await request(id, "/api/planning/ingredients", "POST", { name: "Rice", unit: "g" }));
    expect(created.status).toBe(201);
    const ingredient = (await created.json()).ingredient;
    const createdRecipe = await recipesRoute.POST(await request(id, "/api/planning/recipes", "POST", payload(ingredient.id)));
    expect(createdRecipe.status).toBe(201);
    const recipe = (await createdRecipe.json()).recipe;
    expect(createdRecipe.headers.get("Cache-Control")).toBe("private, no-store");
    expect(createdRecipe.headers.get("Vary")).toBe("Cookie");
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes?search=rice"))).status).toBe(200);
    expect((await recipeRoute.GET(await request(id, `/api/planning/recipes/${recipe.id}`), params(recipe.id))).status).toBe(200);
    expect((await ingredientRoute.PATCH(await request(id, `/api/planning/ingredients/${ingredient.id}`, "PATCH", {
      expected_revision: 1, name: "Brown rice", unit: "kg"
    }), params(ingredient.id))).status).toBe(200);
    const searched = await ingredientsRoute.GET(await request(id, "/api/planning/ingredients?search=brown"));
    expect((await searched.json()).ingredients).toEqual([expect.objectContaining({ id: ingredient.id, revision: 2 })]);
    expect((await recipeRoute.PATCH(await request(id, `/api/planning/recipes/${recipe.id}`, "PATCH", { expected_revision: 1, archived: true }), params(recipe.id))).status).toBe(200);
    const conflict = await recipeRoute.PATCH(await request(id, `/api/planning/recipes/${recipe.id}`, "PATCH", { expected_revision: 1, title: "Stale" }), params(recipe.id));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).code).toBe("planning_conflict");
    expect((await ingredientRoute.DELETE(await request(id, `/api/planning/ingredients/${ingredient.id}`, "DELETE", { expected_revision: 2 }), params(ingredient.id))).status).toBe(409);
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes?archived=true"))).status).toBe(200);
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes?archived=invalid"))).status).toBe(400);
    const unused = await run(context => planning.createIngredient(context, { name: "Unused", unit: "ml" }));
    expect((await ingredientRoute.DELETE(await request(id, `/api/planning/ingredients/${unused.id}`, "DELETE", { expected_revision: 1 }), params(unused.id))).status).toBe(200);
    const foreign = await seed(f.b);
    expect((await recipeRoute.GET(await request(id, `/api/planning/recipes/${foreign.recipe.id}`), params(foreign.recipe.id))).status).toBe(404);
    expect((await recipeRoute.PATCH(await request(id, `/api/planning/recipes/${foreign.recipe.id}`, "PATCH", { expected_revision: 1, title: "Foreign" }), params(foreign.recipe.id))).status).toBe(404);
    expect((await ingredientRoute.GET(await request(id, `/api/planning/ingredients/${foreign.ingredient.id}`), params(foreign.ingredient.id))).status).toBe(404);
    expect((await recipeRoute.GET(await request(id, "/api/planning/recipes/bad"), params("bad"))).status).toBe(400);
    expect((await recipesRoute.POST(await request(id, "/api/planning/recipes", "POST", { ...payload(foreign.ingredient.id) }))).status).toBe(400);
  });

  it("requires context/CSRF/origin/membership and rejects session reuse after household switching", async () => {
    const { recipe } = await seed(), id = await login();
    for (const headers of [{ "X-Monura-CSRF": "" }, { origin: "https://foreign.example.invalid" }] as Record<string, string>[]) {
      expect((await recipesRoute.POST(await request(id, "/api/planning/recipes", "POST", {}, headers))).status).toBe(403);
    }
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes", "GET", undefined, { "X-Monura-Context": "stale" }))).status).toBe(409);
    expect((await recipesRoute.GET(new NextRequest(`${origin}/api/planning/recipes`))).status).toBe(401);
    await expect(f.run(f.a, "recipes", context => planning.fetchRecipes(context), "admin")).rejects.toThrow("Not found");
    const revision = (await getActiveSession(id)).session!.revision;
    await selectSessionHousehold(id, f.b, revision);
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes", "GET", undefined, { "X-Monura-Context": revision }))).status).toBe(409);
    expect((await recipeRoute.GET(await request(id, `/api/planning/recipes/${recipe.id}`), params(recipe.id))).status).toBe(404);
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=FALSE WHERE household_id=$1 AND module_id='recipes'", [f.b]);
    expect((await recipesRoute.GET(await request(id, "/api/planning/recipes"))).status).toBe(404);
  });

  it("never initializes Planning or Pantry for the independent recipe book", async () => {
    await seed();
    const tables = (await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1", [f.schema])).rows.map(row => row.table_name);
    for (const table of ["items", "zones", "pantry_standard_items", "shopping_lists", "shopping_list_items", "planning_procurement_runs"]) expect(tables).not.toContain(table);
  });
});
