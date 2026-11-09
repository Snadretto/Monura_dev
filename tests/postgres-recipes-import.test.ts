import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchIngredients, fetchRecipes, createIngredient, updateIngredient } from "@/lib/server/modules/recipes/recipe-service";
import { previewRecipeUrlImport, saveImportedRecipe } from "@/lib/server/modules/recipes/recipe-import-service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as previewRoute from "@/app/api/planning/recipe-import/route";
import * as confirmRoute from "@/app/api/planning/recipe-import/confirm/route";
import * as fetcher from "@/lib/server/recipe-sources/fetch";

// Only the deferred release-readiness bit is mocked. DB, RLS, auth and HTTP are real.
vi.mock("@/lib/modules", async importOriginal => {
  const { recipesTestCatalog } = await import("./helpers/recipes-test-catalog");
  return recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>());
});

const describePostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const input = () => ({ reviewed: true, title: "Synthetic rice", base_servings: "4", instructions: "Cook carefully.",
  source_url: "https://recipes.example.org/rice", attribution: "Synthetic kitchen", ingredients: [
    { name: "Rice", preferred_unit: "g", quantity: "300", unit: "g", note: "300 g Rice" },
    { name: "Salt", preferred_unit: "g", quantity: null, unit: null, note: "to taste" }
  ] });

describePostgres("reviewed URL imports with real household transactions", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  const run = <T>(work: (context: HouseholdContext) => Promise<T>, household?: string) => f.run(household ?? f.a, "recipes", work);
  beforeAll(async () => { f = await postgresRecipesFixture(); });
  beforeEach(async () => { vi.restoreAllMocks(); for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterAll(async () => { vi.restoreAllMocks(); for (const id of sessions) removeSession(id); await f?.close(); });
  async function request(path: string, payload: unknown, subject = "both", overrides: Record<string, string> = {}) {
    const id = await createSession({ access_token: "synthetic-access", expires_in: 3600 }, { username: "synthetic", displayName: "Synthetic", email: "synthetic@example.invalid" }, { issuer: f.issuer, subject }, "synthetic-nonce");
    sessions.push(id);
    if (subject !== "admin") await selectSessionHousehold(id, f.a, (await getActiveSession(id)).session!.revision);
    const session = (await getActiveSession(id)).session!;
    const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(`${origin}${path}`, { method: "POST", headers: { cookie: `monura_session=${id}`, origin, "content-type": "application/json",
      "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...overrides }, body: JSON.stringify(payload) });
  }
  it("saves source, attribution, exact and manual rows atomically without Pantry or shopping work", async () => {
    const recipe = await run(context => saveImportedRecipe(context, input()));
    expect(recipe).toMatchObject({ title: "Synthetic rice", baseServings: "4", sourceUrl: input().source_url,
      instructions: "Cook carefully.\n\nSource attribution: Synthetic kitchen", ingredients: [{ ingredientName: "Rice", quantity: "300", unit: "g" }, { ingredientName: "Salt", quantity: null, unit: null, note: "to taste" }] });
    expect(await run(context => fetchRecipes(context), f.b)).toEqual([]);
    expect(await run(context => fetchIngredients(context), f.b)).toEqual([]);
    expect((await f.pool.query("SELECT to_regclass(current_schema() || '.shopping_lists') AS planning")).rows[0].planning).toBeNull();
    expect((await f.pool.query("SELECT to_regclass(current_schema() || '.items') AS pantry")).rows[0].pantry).toBeNull();
  });
  it("requires explicit review, serving/amount precision and mutually exclusive ingredient choices", async () => {
    for (const payload of [{ ...input(), reviewed: false }, { ...input(), base_servings: "one cake" }, { ...input(), base_servings: "1/3" }, { ...input(), ingredients: [{ ...input().ingredients[0], unit: "EL" }] },
      { ...input(), ingredients: [{ ...input().ingredients[0], ingredient_id: "00000000-0000-4000-8000-000000000001", expected_revision: 1 }] }]) {
      await expect(run(context => saveImportedRecipe(context, payload))).rejects.toThrow();
    }
    expect(await run(context => fetchRecipes(context))).toEqual([]);
    expect(await run(context => fetchIngredients(context))).toEqual([]);
  });
  it("requires explicit reuse for matching names, checks revisions/households and preserves existing properties", async () => {
    const ingredient = await run(context => createIngredient(context, { name: "Rice", unit: "kg" }));
    await expect(run(context => saveImportedRecipe(context, input()))).rejects.toThrow("already exists");
    const reused = { ...input(), ingredients: [{ ingredient_id: ingredient.id, expected_revision: ingredient.revision, quantity: "300", unit: "g", note: "original" }] };
    expect((await run(context => saveImportedRecipe(context, reused))).ingredients[0].ingredientId).toBe(ingredient.id);
    expect((await run(context => fetchIngredients(context)))[0]).toEqual(ingredient);
    await expect(run(context => saveImportedRecipe(context, reused), f.b)).rejects.toThrow("unavailable");
    await run(context => updateIngredient(context, ingredient.id, { expected_revision: 1, name: "Brown rice" }));
    await expect(run(context => saveImportedRecipe(context, reused))).rejects.toThrow("changed");
  });
  it("rolls back created ingredients after a later conflict or recipe write failure", async () => {
    await run(context => createIngredient(context, { name: "Salt", unit: "g" }));
    await expect(run(context => saveImportedRecipe(context, input()))).rejects.toThrow("already exists");
    expect((await run(context => fetchIngredients(context))).map(row => row.name)).toEqual(["Salt"]);
    await f.pool.query("CREATE FUNCTION reject_import() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END $$");
    await expect(run(async context => {
      await f.pool.query("CREATE TRIGGER reject_import BEFORE INSERT ON recipes_recipes FOR EACH ROW EXECUTE FUNCTION reject_import()");
      return saveImportedRecipe(context, { ...input(), ingredients: [input().ingredients[0]] });
    })).rejects.toThrow("synthetic write failure");
    await f.pool.query("DROP TRIGGER reject_import ON recipes_recipes");
    expect((await run(context => fetchIngredients(context))).map(row => row.name)).toEqual(["Salt"]);
    expect(await run(context => fetchRecipes(context))).toEqual([]);
  });
  it("serializes concurrent new-name saves without leaving duplicate or orphan ingredients", async () => {
    const results = await Promise.allSettled([run(context => saveImportedRecipe(context, input())), run(context => saveImportedRecipe(context, input()))]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await run(context => fetchRecipes(context))).toHaveLength(1);
    expect(await run(context => fetchIngredients(context))).toHaveLength(2);
  });
  it("previews offline provider data without any writes and rejects forged/expired contexts", async () => {
    const provider = vi.spyOn(fetcher, "fetchRecipePage").mockResolvedValue({ sourceUrl: input().source_url,
      html: '<script type="application/ld+json">{"@type":"Recipe","name":"Preview","recipeYield":"2","recipeIngredient":["50 g Rice"],"recipeInstructions":"Cook."}</script>' });
    expect((await run(context => previewRecipeUrlImport(context, { url: input().source_url }))).recipes[0].title).toBe("Preview");
    expect(await run(context => fetchIngredients(context))).toEqual([]); expect(await run(context => fetchRecipes(context))).toEqual([]);
    let expired!: HouseholdContext; await run(async context => { expired = context; });
    await expect(previewRecipeUrlImport(expired, { url: input().source_url })).rejects.toThrow("context");
    await expect(previewRecipeUrlImport({} as HouseholdContext, { url: input().source_url })).rejects.toThrow("context");
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("enforces HTTP CSRF/revision/admin boundaries before fetching or saving and returns private responses", async () => {
    const provider = vi.spyOn(fetcher, "fetchRecipePage").mockResolvedValue({ sourceUrl: input().source_url, html: "<html>No recipe</html>" });
    const path = "/api/planning/recipe-import";
    for (const headers of [{ "X-Monura-CSRF": "wrong" }, { "X-Monura-Context": "old" }, { origin: "https://evil.example.org" }] as Record<string, string>[]) {
      const result = await previewRoute.POST(await request(path, { url: input().source_url }, "both", headers));
      expect([403, 409]).toContain(result.status);
    }
    expect((await previewRoute.POST(await request(path, { url: input().source_url }, "admin"))).status).toBe(409);
    expect(provider).not.toHaveBeenCalled();
    const preview = await previewRoute.POST(await request(path, { url: input().source_url }));
    expect(preview.status).toBe(200); expect(preview.headers.get("cache-control")).toBe("private, no-store"); expect(preview.headers.get("vary")).toBe("Cookie");
    const invalid = await confirmRoute.POST(await request(path + "/confirm", { ...input(), reviewed: false }));
    expect(invalid.status).toBe(400); expect(await run(context => fetchRecipes(context))).toEqual([]);
    const saved = await confirmRoute.POST(await request(path + "/confirm", input()));
    expect(saved.status).toBe(201); expect((await saved.json()).recipe.title).toBe("Synthetic rice");
    expect(provider).toHaveBeenCalledTimes(1);
  });
});
