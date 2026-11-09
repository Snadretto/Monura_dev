import * as recipes from "@/lib/server/modules/recipes/service";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as loader from "@/lib/server/module-backend-loader";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import type { AuthorizedPantryStock } from "@/lib/server/integrations/pantry-stock-proof";
import * as stockRoute from "@/app/api/planning/pantry-stock/route";
import * as linkRoute from "@/app/api/planning/ingredients/[id]/pantry-link/route";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { ensureDatabase } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
vi.mock("@/lib/modules", async importOriginal => (await import("./helpers/recipes-test-catalog")).recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>()));
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
describePg("authorized Pantry links and independent snapshot transactions", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(["recipes","planning","pantry"]); });
  beforeEach(async () => { sessions.splice(0).forEach(removeSession); await f.reset(); });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const p = <T>(work: Parameters<typeof f.run<T>>[2], household?: string) => f.run(household ?? f.a, "pantry", work);
  const s = <T>(work: Parameters<typeof f.run<T>>[2], household?: string) => f.run(household ?? f.a, "recipes", work);
  async function seed(household?: string) {
    const standard = await p(context => pantry.createStandardItem(context, { name: "Rice", unit: "kg", category: "Pantry" }), household);
    for (const [name, quantity] of [["Shelf", 0.2], ["Cellar", 0.3]] as const) await p(async context => { await pantry.createZone(context, { name }); await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: name, quantity, minimum_quantity: 9 }); }, household);
    const ingredient = await s(context => recipes.createIngredient(context, { name: "Rice", unit: "g" }), household);
    return { standard, ingredient };
  }
  async function login(household?: string, subject = "both") {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: subject, displayName: "Synthetic", email: "member@example.invalid" }, { issuer: f.issuer, subject }, "nonce");
    sessions.push(id); await selectSessionHousehold(id, household ?? f.a, (await getActiveSession(id)).session!.revision); return id;
  }
  async function request(sessionId: string, path: string, method = "GET", body?: unknown, headers = {}) {
    const session = (await getActiveSession(sessionId)).session!, origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(origin + path, { method, headers: { cookie: `monura_session=${sessionId}`, origin, "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  async function link(id: string, ingredient: { id: string; revision: number }, standard: { id: number; referenceId: string }) {
    return linkRoute.PUT(await request(id, `/api/planning/ingredients/${ingredient.id}/pantry-link`, "PUT", { expected_revision: ingredient.revision, standard_item_id: standard.id, reference_id: standard.referenceId }), params(ingredient.id));
  }
  async function view(id: string, date = "2026-10-19") { return stockRoute.GET(await request(id, `/api/planning/pantry-stock?scheduled_on=${date}`)); }
  it("reads both zones exactly under separate module contexts, with private response headers", async () => {
    const { standard, ingredient } = await seed(), id = await login();
    expect((await link(id, ingredient, standard)).status).toBe(200);
    const response = await view(id), { snapshot } = await response.json();
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store"); expect(response.headers.get("vary")).toBe("Cookie");
    expect(snapshot).toMatchObject({ schemaVersion: 1, contextRevision: (await getActiveSession(id)).session!.revision, ingredients: [{ eligibleQuantity: "500", baseUnit: "g", issues: [] }] });
    expect(snapshot.ingredients[0].positions).toHaveLength(2); expect(snapshot).not.toHaveProperty("householdId");
    expect((await p(context => pantry.fetchItems(context))).map(item => item.quantity)).toEqual([0.2, 0.3]);
  });
  it("rejects foreign/reused pairs, incompatible links, duplicate links and stale revisions", async () => {
    const a = await seed(), b = await seed(f.b), id = await login();
    expect((await link(id, a.ingredient, b.standard)).status).toBe(409);
    expect((await link(id, b.ingredient, a.standard)).status).toBe(404);
    const incompatible = await p(context => pantry.createStandardItem(context, { name: "Water", unit: "ml", category: "Pantry" }));
    expect((await link(id, a.ingredient, incompatible)).status).toBe(409);
    expect((await link(id, a.ingredient, a.standard)).status).toBe(200);
    expect((await link(id, a.ingredient, a.standard)).status).toBe(409);
    const another = await s(context => recipes.createIngredient(context, { name: "Brown rice", unit: "kg" }));
    expect((await link(id, another, a.standard)).status).toBe(409);
  });
  it("does not count free items, legacy units, invalid quantities or MHD review stock", async () => {
    const { standard, ingredient } = await seed(), id = await login(); await link(id, ingredient, standard);
    await p(context => pantry.createItem(context, { name: "Rice", category: "Pantry", storage_zone: "Shelf", quantity: 999, unit: "g" }));
    const items = await p(context => pantry.fetchItems(context));
    await f.pool.query("UPDATE items SET best_before='2026-10-18' WHERE id=$1", [items.find(item => item.standardItemId === standard.id)!.id]);
    let snapshot = (await (await view(id)).json()).snapshot;
    expect(snapshot.ingredients[0].eligibleQuantity).toBe("300"); expect(snapshot.ingredients[0].issues).toContain("expiry_review"); expect(snapshot.unassignedItems).toHaveLength(1);
    await f.pool.query("UPDATE items SET quantity='NaN'::float8 WHERE standard_item_id=$1", [standard.id]);
    snapshot = (await (await view(id)).json()).snapshot; expect(snapshot.ingredients[0].issues).toContain("invalid_stock_quantity");
    await f.pool.query("UPDATE pantry_standard_items SET unit='pack' WHERE id=$1", [standard.id]);
    snapshot = (await (await view(id)).json()).snapshot; expect(snapshot.ingredients[0]).toMatchObject({ eligibleQuantity: null, issues: ["incompatible_unit"] });
  });
  it("rejects a stock response if ingredient links changed between its Planning steps", async () => {
    const { ingredient } = await seed(), id = await login();
    vi.spyOn(loader, "loadPantryBackend").mockResolvedValue({ ...pantry, readPantryStock: async context => {
      const snapshot = await pantry.readPantryStock(context);
      // Separate privileged fixture connection simulates a concurrent committed write.
      await f.pool.query("UPDATE recipes_ingredients SET revision=revision+1 WHERE id=$1", [ingredient.id]);
      return snapshot;
    } });
    const response = await view(id); expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("planning_conflict");
  });
  it("serializes competing links to the same Pantry reference", async () => {
    const { ingredient, standard } = await seed(), id = await login();
    const second = await s(context => recipes.createIngredient(context, { name: "Other rice", unit: "g" }));
    expect((await Promise.all([link(id, ingredient, standard), link(id, second, standard)])).map(response => response.status).sort()).toEqual([200, 409]);
  });
  it("keeps references stable on rename/unit conversion and rejects UUID edits even in SQL", async () => {
    const { standard } = await seed();
    const updated = await p(context => pantry.updateStandardItem(context, standard.id, { name: "Brown rice", unit: "g" }));
    expect(updated?.referenceId).toBe(standard.referenceId);
    expect((await p(context => pantry.fetchItems(context))).map(item => item.quantity)).toEqual([200, 300]);
    await expect(f.pool.query("UPDATE pantry_standard_items SET reference_id=$1 WHERE id=$2", [randomUUID(), standard.id])).rejects.toMatchObject({ code: "23514" });
    await f.pool.query("UPDATE pantry_standard_items SET reference_id=reference_id WHERE id=$1", [standard.id]);
  });
  it("does not reconnect after Pantry purge recreates the same numeric ID", async () => {
    const { ingredient, standard } = await seed(), id = await login(); await link(id, ingredient, standard);
    process.env.MONURA_ENABLED_MODULES = "recipes,planning";
    const plan = await planModuleDataPurge("pantry"); await purgeModuleData("pantry", plan.planHash);
    expect((await s(context => recipes.getIngredient(context, ingredient.id)))?.pantryReferenceId).toBe(standard.referenceId);
    process.env.MONURA_ENABLED_MODULES = "recipes,pantry,planning"; await ensureDatabase(["pantry"]); await f.grant();
    const replacement = await p(context => pantry.createStandardItem(context, { name: "Rice", category: "Pantry", unit: "kg" }));
    expect(replacement.id).toBe(standard.id); expect(replacement.referenceId).not.toBe(standard.referenceId);
    const snapshot = (await (await view(id)).json()).snapshot;
    expect(snapshot.ingredients[0]).toMatchObject({ eligibleQuantity: null, issues: ["missing_reference"] });
  });
  it("requires Pantry for unlink too, while Recipes-only preserves the existing identity", async () => {
    const { ingredient, standard } = await seed(), id = await login(); await link(id, ingredient, standard);
    process.env.MONURA_ENABLED_MODULES = "recipes";
    const spy = vi.spyOn(loader, "loadPantryBackend");
    expect((await view(id)).status).toBe(404);
    expect((await link(id, { ...ingredient, revision: 2 }, standard)).status).toBe(404);
    const response = await linkRoute.DELETE(await request(id, "/api/planning/ingredients/" + ingredient.id + "/pantry-link", "DELETE", { expected_revision: 2 }), params(ingredient.id));
    expect(response.status).toBe(404); expect(spy).not.toHaveBeenCalled();
    expect((await s(context => recipes.getIngredient(context,ingredient.id)))?.pantryReferenceId).toBe(standard.referenceId);
  });
  it("increments its owning ingredient revision once and preserves an unchanged explicit mapping", async () => {
    const { ingredient, standard } = await seed(), id = await login();
    expect((await link(id,ingredient,standard)).status).toBe(200);
    expect((await s(context => recipes.getIngredient(context,ingredient.id)))?.revision).toBe(2);
    expect((await link(id,{...ingredient,revision:2},standard)).status).toBe(200);
    expect((await s(context => recipes.getIngredient(context,ingredient.id)))?.revision).toBe(2);
    const removed = await linkRoute.DELETE(await request(id,"/api/recipes/ingredients/x/pantry-link","DELETE",{expected_revision:2}),params(ingredient.id));
    expect(removed.status).toBe(200);
    expect((await s(context => recipes.getIngredient(context,ingredient.id)))?.pantryReferenceId).toBeNull();
  });
  it("rejects JSON lookalikes, foreign provenance and use of a foreign module context for Pantry SQL", async () => {
    const { ingredient, standard } = await seed();
    const stock = await p(context => pantry.readPantryStock(context));
    const input = { expected_revision: 1, standard_item_id: standard.id, reference_id: standard.referenceId };
    const id = await login();
    await expect(withRecipesIntegration(await request(id,"/api/recipes/pantry-stock"),"recipes-pantry",steps => steps.recipes(async context => { await recipes.setRecipePantryLink(context,ingredient.id,input,JSON.parse(JSON.stringify(stock)) as AuthorizedPantryStock); return NextResponse.json({}); },"write"))).rejects.toThrow("context");
    const foreign = await p(context => pantry.readPantryStock(context), f.b);
    await expect(withRecipesIntegration(await request(id,"/api/recipes/pantry-stock"),"recipes-pantry",steps => steps.recipes(async context => { await recipes.setRecipePantryLink(context,ingredient.id,input,foreign); return NextResponse.json({}); },"write"))).rejects.toThrow("context");
    await expect(s(context => pantry.readPantryStock(context))).rejects.toThrow("context");
  });
  it("stops a multi-step read after a session switch, revoked membership or lost module grant", async () => {
    await seed(); const id = await login();
    const original = await request(id, "/api/planning/pantry-stock?scheduled_on=2026-10-19");
    let finalCalls = 0;
    await expect(withRecipesIntegration(original,"recipes-pantry", async steps => {
      await steps.pantry(context => pantry.readPantryStock(context));
      await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision);
      await steps.recipes(async () => { finalCalls++; }); return NextResponse.json({});
    })).rejects.toThrow("context"); expect(finalCalls).toBe(0);
    await selectSessionHousehold(id, f.a, (await getActiveSession(id)).session!.revision);
    await expect(withRecipesIntegration(await request(id, "/api/planning/pantry-stock"),"recipes-pantry", async steps => {
      await steps.pantry(context => pantry.readPantryStock(context));
      await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id='pantry'", [f.a]);
      await steps.recipes(async () => { finalCalls++; }); return NextResponse.json({});
    })).rejects.toThrow("Not found"); expect(finalCalls).toBe(0);
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=true WHERE household_id=$1 AND module_id='pantry'", [f.a]);
    await expect(withRecipesIntegration(await request(id, "/api/planning/pantry-stock"),"recipes-pantry", async steps => {
      await steps.pantry(context => pantry.readPantryStock(context));
      await f.pool.query("UPDATE monura_household_memberships SET is_active=false WHERE household_id=$1 AND identity_id=$2", [f.a, f.identities.both]);
      await steps.recipes(async () => { finalCalls++; }); return NextResponse.json({});
    })).rejects.toThrow(/Not found|Household context/); expect(finalCalls).toBe(0);
  });
  it("surfaces operational Pantry failures as local 503 without data or schema error leakage", async () => {
    const { ingredient, standard } = await seed(), id = await login();
    vi.spyOn(loader, "loadPantryBackend").mockRejectedValue(new Error("synthetic-sensitive-connection-info"));
    const response = await link(id, ingredient, standard); expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("synthetic-sensitive");
    expect((await s(context => recipes.getIngredient(context, ingredient.id)))?.revision).toBe(1);
    expect(await s(context => recipes.fetchRecipes(context))).toEqual([]);
  });
  it("enforces CSRF, unknown payload fields and current household module assignments", async () => {
    const { ingredient, standard } = await seed(), id = await login();
    const body = { expected_revision: 1, standard_item_id: standard.id, reference_id: standard.referenceId };
    expect((await linkRoute.PUT(await request(id, "/api/planning/ingredients/" + ingredient.id + "/pantry-link", "PUT", body, { "X-Monura-CSRF": "wrong" }), params(ingredient.id))).status).toBe(403);
    expect((await linkRoute.PUT(await request(id, "/api/planning/ingredients/" + ingredient.id + "/pantry-link", "PUT", { ...body, stock_quantity: "99999" }), params(ingredient.id))).status).toBe(400);
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id='pantry'", [f.a]);
    const spy = vi.spyOn(loader, "loadPantryBackend"); expect((await view(id)).status).toBe(404); expect(spy).not.toHaveBeenCalled();
  });
});
