import * as mealRoute from "@/app/api/recipes/meals/[id]/route";
import * as mealsRoute from "@/app/api/recipes/meals/route";
import * as runsRoute from "@/app/api/planning/procurement-runs/route";
import * as runRoute from "@/app/api/planning/procurement-runs/[id]/route";
import * as linkRoute from "@/app/api/recipes/ingredients/[id]/pantry-link/route";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import { NextResponse } from "next/server";
import * as recipes from "@/lib/server/modules/recipes/service";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as planning from "@/lib/server/modules/planning/service";
import * as loader from "@/lib/server/module-backend-loader";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as previewRoute from "@/app/api/planning/procurement-runs/[id]/preview/route";
import * as confirmRoute from "@/app/api/planning/procurement-runs/[id]/confirm/route";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import type { ProcurementPreview, ProcurementConfirmation } from "@/lib/types";
vi.mock("@/lib/modules", async importOriginal => (await import("./helpers/recipes-test-catalog")).recipesTestCatalog(await importOriginal<typeof import("@/lib/modules")>()));
const describePg = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describePg("procurement preview and atomic shopping confirmation", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(["recipes","planning","pantry"]); });
  beforeEach(async () => { await f.reset(); });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const p = <T>(work: Parameters<typeof f.run<T>>[2], household?: string) => f.run(household ?? f.a, "pantry", work);
  const s = <T>(work: Parameters<typeof f.run<T>>[2], household?: string) => f.run(household ?? f.a, "planning", work);
  async function login(household = f.a, subject = "both") {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: subject, displayName: "Synthetic", email: "member@example.invalid" }, { issuer: f.issuer, subject }, "nonce");
    sessions.push(id); await selectSessionHousehold(id, household, (await getActiveSession(id)).session!.revision); return id;
  }
  async function request(id: string, path: string, payload: unknown, headers = {}) {
    const session = (await getActiveSession(id)).session!, origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(origin + path, { method: "POST", headers: { cookie: `monura_session=${id}`, origin, "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...headers }, body: JSON.stringify(payload) });
  }
  const r = <T>(work: Parameters<typeof f.run<T>>[2], household?: string) => f.run(household ?? f.a,"recipes",work);
  async function http(sessionId: string,path: string,method: string,body: unknown) {
    const original = await request(sessionId,path,body);
    return new NextRequest(original,{method});
  }
  async function changeMeal(sessionId: string,id: string,body: unknown,method = "PATCH") {
    const response = await mealRoute[method as "PATCH" | "DELETE"](await http(sessionId,"/api/recipes/meals/"+id,method,body),params(id));
    expect(response.status,JSON.stringify(await response.clone().json())).toBe(200); return response;
  }
  async function seed(household = f.a) {
    const session = await login(household);
    const standard = await p(context => pantry.createStandardItem(context, { name: "Rice", unit: "g", category: "Pantry" }), household);
    await p(async context => { await pantry.createZone(context, { name: "Shelf" }); await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: "Shelf", quantity: 500, minimum_quantity: 999 }); }, household);
    const ingredient = await r(context => recipes.createIngredient(context, { name: "Rice", unit: "g" }), household);
    expect((await linkRoute.PUT(await http(session,"/api/recipes/ingredients/x/pantry-link","PUT",{ expected_revision:1,standard_item_id:standard.id,reference_id:standard.referenceId }),params(ingredient.id))).status).toBe(200);
    const recipe = await r(context => recipes.createRecipe(context, { title: "Rice bowl", base_servings: "2", ingredients: [{ ingredient_id: ingredient.id, quantity: "300", unit: "g" }] }), household);
    const list = await s(context => planning.createShoppingList(context, { name: "Weekly", notes: "Keep me" }), household);
    const meal = (await (await mealsRoute.POST(await http(session,"/api/recipes/meals","POST",{recipe_id:recipe.id,scheduled_on:"2026-10-19",target_servings:"4"}))).json()).meal;
    const run = (await (await runsRoute.POST(await request(session,"/api/planning/procurement-runs",{start_on:"2026-10-19",end_on:"2026-11-01",shopping_list_id:list.id}))).json()).run;
    return { standard, ingredient, recipe, list, meal: meal!, run, session };
  }
  async function preview(session: string, runId: string, revision = 1, extra = {}) {
    return previewRoute.POST(await request(session, `/api/planning/procurement-runs/${runId}/preview`, { expected_revision: revision, ...extra }), params(runId));
  }
  function confirmationPayload(preview: ProcurementPreview) {
    return { preview_id: preview.id, expected_revision: preview.runRevision, acknowledgements: preview.result.requiredAcknowledgements,
      expiry_decisions: preview.decisions.expiryDecisions, purchase_decisions: preview.decisions.purchaseDecisions };
  }
  async function confirm(session: string, preview: ProcurementPreview, overrides = {}) {
    return confirmRoute.POST(await request(session, `/api/planning/procurement-runs/${preview.runId}/confirm`, { ...confirmationPayload(preview), ...overrides }), params(preview.runId));
  }
  async function getPreview(seedValue: Awaited<ReturnType<typeof seed>>, revision = 1, extra = {}) {
    const response = await preview(seedValue.session, seedValue.run.id, revision, extra);
    const body = await response.json();
    expect(body, JSON.stringify(body)).toHaveProperty("preview"); expect(response.status).toBe(201);
    return body.preview as ProcurementPreview;
  }
  it("creates a private 15-minute preview without list writes, then an immutable receipt with one generated item", async () => {
    const v = await seed(), before = await s(context => planning.fetchShoppingLists(context)), view = await getPreview(v);
    expect(new Date(view.expiresAt).getTime() - new Date(view.createdAt).getTime()).toBe(900000);
    expect(view.result.lines[0]).toMatchObject({ name: "Rice", purchase: "100", shortage: { display: "100" } });
    expect(await s(context => planning.fetchShoppingLists(context))).toEqual(before);
    const response = await confirm(v.session, view), body = await response.json();
    expect(body, JSON.stringify(body)).toHaveProperty("confirmation"); expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const items = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ source: "recipe_run", amount: "100", structuredQuantity: "100", unit: "g", ingredientId: v.ingredient.id, runId: v.run.id, runStatus: "active" });
    expect(items[0].provenance![0].mealId).toBe(v.meal.id);
    expect((await p(context => pantry.fetchItems(context)))[0].quantity).toBe(500);
    await expect(f.pool.query("UPDATE planning_procurement_previews SET confirmation=NULL,confirmation_payload=NULL,confirmed_at=NULL WHERE id=$1", [view.id])).rejects.toThrow("immutable");
    await expect(f.pool.query("DELETE FROM planning_procurement_previews WHERE id=$1", [view.id])).rejects.toThrow("immutable");
  });
  it("confirms two scaled recipes across weeks and stock zones without changing manual items or Pantry", async () => {
    const v = await seed();
    const originalStock = (await p(context => pantry.fetchItems(context)))[0];
    await p(context => pantry.updateItem(context, originalStock.id, { quantity: 200 }));
    await p(async context => {
      await pantry.createZone(context, { name: "Other shelf" });
      await pantry.createItem(context, { standard_item_id: v.standard.id, storage_zone: "Other shelf", quantity: 300 });
    });
    const second = await r(context => recipes.createRecipe(context, { title: "Second rice dish", base_servings: "2",
      ingredients: [{ ingredient_id: v.ingredient.id, quantity: "500", unit: "g" }] }));
    expect((await mealsRoute.POST(await request(v.session,"/api/recipes/meals",{recipe_id:second!.id,scheduled_on:"2026-10-27",target_servings:"1"}))).status).toBe(201);
    const manual = await s(context => planning.createShoppingListItem(context, v.list.id, { name: "Rice", amount: "one bag", notes: "Keep my text", is_checked: true }));
    const stock = await p(context => pantry.fetchItems(context));
    const revision = (await s(context => planning.fetchProcurementRuns(context)))[0].revision;
    const view = await getPreview(v, revision);
    expect(view.result.lines).toHaveLength(1);
    expect(view.result.lines[0]).toMatchObject({ name: "Rice", purchase: "350", shortage: { display: "350" } });
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toEqual([manual]);
    const response = await confirm(v.session, view);
    expect(response.status).toBe(200);
    const receipt = (await response.json()).confirmation;
    const items = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(items.find(item => item.id === manual!.id)).toEqual(manual);
    const generated = items.find(item => item.source === "recipe_run")!;
    expect(generated).toMatchObject({ name: "Rice", amount: "350", unit: "g", structuredQuantity: "350", runId: v.run.id });
    expect(new Set(generated.provenance!.map(source => source.mealId)).size).toBe(2);
    expect(await p(context => pantry.fetchItems(context))).toEqual(stock);
    expect((await (await confirm(v.session, view)).json()).confirmation).toEqual(receipt);
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toEqual(items);
  });
  it("serializes simultaneous confirmation and replays the same receipt without restoring later list edits", async () => {
    const v = await seed(), view = await getPreview(v);
    const responses = await Promise.all([confirm(v.session, view), confirm(v.session, view)]);
    const receipts: ProcurementConfirmation[] = [];
    for (const response of responses) { expect(response.status).toBe(200); receipts.push((await response.json()).confirmation); }
    expect(receipts[1]).toEqual(receipts[0]);
    const itemId = receipts[0].createdItemIds[0];
    await s(context => planning.updateShoppingListItem(context, itemId, { notes: "Preserved after replay", is_checked: true }));
    const after = await s(context => planning.fetchShoppingLists(context));
    expect((await (await confirm(v.session, view)).json()).confirmation).toEqual(receipts[0]);
    expect(await s(context => planning.fetchShoppingLists(context))).toEqual(after);
    expect((await confirm(v.session, view, { acknowledgements: ["different"] })).status).toBe(409);
    await s(context => planning.finishProcurementRun(context, v.run.id, { expected_revision: 3, inventory_reconciled: true }, "closed"));
    vi.spyOn(Date, "now").mockReturnValue(new Date(view.expiresAt).getTime() + 1);
    expect((await confirm(v.session, view)).status).toBe(200);
  });
  it("keeps unchanged generated rows on a fresh preview without touching their quantities, metadata or timestamps", async () => {
    const v = await seed(); await confirm(v.session, await getPreview(v));
    const before = await s(context => planning.getShoppingList(context, v.list.id));
    const next = await getPreview(v, 2);
    expect(next.result.changes[0].kind).toBe("keep");
    const response = await confirm(v.session, next), receipt = (await response.json()).confirmation;
    expect(response.status).toBe(200); expect(receipt.updatedItemIds).toEqual([]);
    expect(await s(context => planning.getShoppingList(context, v.list.id))).toEqual(before);
  });
  it("rejects expired previews and competing previews without a second list effect", async () => {
    const v = await seed(), first = await getPreview(v), second = await getPreview(v);
    const now = vi.spyOn(Date, "now").mockReturnValue(new Date(first.expiresAt).getTime() + 1);
    expect((await confirm(v.session, first)).status).toBe(409);
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toEqual([]);
    now.mockRestore();
    expect((await confirm(v.session, first)).status).toBe(200);
    expect((await confirm(v.session, second)).status).toBe(409);
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toHaveLength(1);
  });
  it("revalidates Planning after the Pantry read and rejects serialized stock proofs", async () => {
    const v = await seed();
    await expect(withRecipesIntegration(await request(v.session,"/api/planning/x",{}),"recipes-procurement",async steps => {
      const base = await steps.planning(context => planning.readCoordinatedProcurementInput(context,v.run.id));
      if (base instanceof NextResponse) return base;
      const source = await steps.recipes(context => recipes.readRecipesProcurementSource(context,base!));
      if (source instanceof NextResponse) return source;
      const stock = await steps.pantry(context => pantry.readPantryStock(context));
      if (stock instanceof NextResponse) return stock;
      return steps.planning(async context => { await planning.saveCoordinatedProcurementPreview(context,base!,source,JSON.parse(JSON.stringify(stock)),{expected_revision:1}); return NextResponse.json({}); },"write");
    })).rejects.toThrow("context");
    vi.spyOn(loader, "loadPantryBackend").mockResolvedValue({ ...pantry, readPantryStock: async context => {
      const read = await pantry.readPantryStock(context);
      await f.pool.query("UPDATE planning_procurement_runs SET revision=revision+1 WHERE id=$1", [v.run.id]);
      return read;
    } });
    expect((await preview(v.session, v.run.id)).status).toBe(409);
    expect((await f.pool.query("SELECT id FROM planning_procurement_previews")).rows).toEqual([]);
  });
  it("requires fresh previews for changes to stock, portions, revisions or decision payloads", async () => {
    const v = await seed(), view = await getPreview(v);
    await p(async context => { const item = (await pantry.fetchItems(context))[0]; await pantry.adjustQuantity(context, item.id, 1); });
    expect((await confirm(v.session, view)).status).toBe(409);
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toEqual([]);
    const fresh = await getPreview(v);
    await changeMeal(v.session,v.meal.id,{ expected_revision: 1, target_servings: "5" });
    expect((await confirm(v.session, fresh)).status).toBe(409);
    const current = await getPreview(v, 1);
    expect((await confirm(v.session, current, { expiry_decisions: [{ item_id: 1, scheduled_on: "2026-10-19", expected_item_fingerprint: "a".repeat(64), include: true }] })).status).toBe(409);
  });
  it("updates and removes only open generated quantities while preserving manual entries and user metadata", async () => {
    const v = await seed();
    const manual = await s(context => planning.createShoppingListItem(context, v.list.id, { name: "Rice", amount: "one bag", unit: "pack", notes: "Manual", is_checked: true }));
    let view = await getPreview(v); expect((await confirm(v.session, view)).status).toBe(200);
    const generated = (await s(context => planning.getShoppingList(context, v.list.id)))!.items.find(row => row.source === "recipe_run")!;
    await s(context => planning.updateShoppingListItem(context, generated.id, { name: "My rice", notes: "Brand preference", details: "Unpolished" }));
    await changeMeal(v.session,v.meal.id,{ expected_revision: 1, target_servings: "5" });
    view = await getPreview(v, 3); expect((await confirm(v.session, view)).status).toBe(200);
    let items = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(items.find(row => row.id === manual!.id)).toEqual(manual);
    expect(items.find(row => row.id === generated.id)).toMatchObject({ name: "My rice", notes: "Brand preference", details: "Unpolished", amount: "250" });
    await changeMeal(v.session,v.meal.id,{expected_revision:2},"DELETE");
    view = await getPreview(v, 4); expect((await confirm(v.session, view)).status).toBe(200);
    items = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(items).toEqual([manual]);
  });
  it("requires a checked purchase decision, handles unstocked quantities and explicitly accepts surplus", async () => {
    const v = await seed(), first = await getPreview(v); await confirm(v.session, first);
    const generated = (await s(context => planning.getShoppingList(context, v.list.id)))!.items[0];
    await s(context => planning.updateShoppingListItem(context, generated.id, { is_checked: true }));
    const unresolved = await getPreview(v, 3);
    expect(unresolved.result.blocked).toBe(true); expect(unresolved.result.purchases[0].quantity).toBe("100");
    expect((await confirm(v.session, unresolved)).status).toBe(400);
    const decisions = [{ shopping_item_id: generated.id, decision: "purchased_not_stocked", quantity: "100" }];
    const resolved = await getPreview(v, 3, { purchase_decisions: decisions });
    expect(resolved.result.lines[0]).toMatchObject({ purchase: "0", purchased: { display: "100" } });
    expect((await confirm(v.session, resolved)).status).toBe(200);
    await changeMeal(v.session,v.meal.id,{ expected_revision: 1, target_servings: "3.5" });
    const surplus = await getPreview(v, 4, { purchase_decisions: decisions });
    expect(surplus.result.lines[0].surplus?.display).toBe("75"); expect(surplus.result.blocked).toBe(true);
    const accepted = await getPreview(v, 4, { purchase_decisions: [{ ...decisions[0], accept_surplus: true }] });
    expect(accepted.result.blocked).toBe(false); expect((await confirm(v.session, accepted)).status).toBe(200);
    const after = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(after).toHaveLength(1); expect(after[0]).toMatchObject({ id: generated.id, isChecked: true, amount: "100" });
  });
  it("makes missing acknowledgement and changed MHD decisions explicit before confirmation", async () => {
    const v = await seed();
    await p(async context => {
      const item = (await pantry.fetchItems(context))[0];
      await pantry.updateItem(context, item.id, { best_before: "2026-10-18" });
    });
    const first = await getPreview(v), option = first.result.expiryOptions[0];
    expect(first.result.lines[0].purchase).toBe("600");
    expect((await confirm(v.session, first, { acknowledgements: [] })).status).toBe(400);
    const choices = [{ item_id: option.itemId, scheduled_on: option.scheduledOn, expected_item_fingerprint: option.fingerprint, include: true }];
    const reviewed = await getPreview(v, 1, { expiry_decisions: choices });
    expect(reviewed.result.lines[0].purchase).toBe("100");
    expect((await confirm(v.session, reviewed)).status).toBe(200);
    const next = await getPreview(v, 2, { expiry_decisions: choices });
    await p(async context => { const item = (await pantry.fetchItems(context))[0]; await pantry.adjustQuantity(context, item.id, 1); });
    expect((await confirm(v.session, next)).status).toBe(409);
  });
  it("keeps a checked purchase generation reviewable after its now-unused Recipes identity is deleted", async () => {
    const v = await seed(); await confirm(v.session,await getPreview(v));
    const bought = (await s(context => planning.getShoppingList(context,v.list.id)))!.items[0];
    await s(context => planning.updateShoppingListItem(context,bought.id,{is_checked:true}));
    const history = (await s(context => planning.getShoppingList(context,v.list.id)))!.items;
    await changeMeal(v.session,v.meal.id,{expected_revision:1},"DELETE");
    const other = await r(context => recipes.createIngredient(context,{name:"Water",unit:"ml"}));
    await r(context => recipes.updateRecipe(context,v.recipe!.id,{expected_revision:1,ingredients:[{ingredient_id:other.id,quantity:"1",unit:"ml"}]}));
    expect(await r(context => recipes.deleteIngredient(context,v.ingredient.id,{expected_revision:2}))).toBe(true);
    const unresolved = await getPreview(v,3); expect(unresolved.result.blocked).toBe(true);
    const reviewed = await getPreview(v,3,{purchase_decisions:[{shopping_item_id:bought.id,decision:"purchased_not_stocked",quantity:"100",accept_surplus:true}]});
    expect(reviewed.result.lines[0]).toMatchObject({name:"Rice",purchase:"0",surplus:{display:"100"}});
    expect((await confirm(v.session,reviewed)).status).toBe(200);
    expect((await s(context => planning.getShoppingList(context,v.list.id)))!.items).toEqual(history);
  });
  it("uses newly recorded Pantry stock without subtracting the checked purchase twice", async () => {
    const v = await seed(); await confirm(v.session, await getPreview(v));
    const item = (await s(context => planning.getShoppingList(context, v.list.id)))!.items[0];
    await s(context => planning.updateShoppingListItem(context, item.id, { is_checked: true }));
    await p(async context => { const stock = (await pantry.fetchItems(context))[0]; await pantry.adjustQuantity(context, stock.id, 100); });
    const view = await getPreview(v, 3, { purchase_decisions: [{ shopping_item_id: item.id, decision: "recorded_in_pantry" }] });
    expect(view.result.lines[0]).toMatchObject({ shortage: { display: "0" }, purchased: { display: "0" }, purchase: "0" });
    expect((await confirm(v.session, view)).status).toBe(200);
  });
  it("rolls back item writes, run revision and receipt together after a late SQL failure", async () => {
    const v = await seed(), view = await getPreview(v);
    await f.pool.query("CREATE FUNCTION reject_preview_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic late confirmation'; END $$");
    vi.spyOn(loader,"loadPlanningBackend").mockResolvedValue({ ...planning, confirmCoordinatedProcurementPreview: async (...args) => {
      await f.pool.query("CREATE TRIGGER reject_preview_confirmation BEFORE UPDATE ON planning_procurement_previews FOR EACH ROW EXECUTE FUNCTION reject_preview_confirmation()");
      return planning.confirmCoordinatedProcurementPreview(...args);
    } });
    expect((await confirm(v.session, view)).status).toBe(500);
    await f.pool.query("DROP TRIGGER reject_preview_confirmation ON planning_procurement_previews"); vi.restoreAllMocks();
    expect((await s(context => planning.getShoppingList(context, v.list.id)))!.items).toEqual([]);
    expect((await s(context => planning.fetchProcurementRuns(context)))[0].revision).toBe(1);
    expect((await f.pool.query("SELECT confirmation FROM planning_procurement_previews WHERE id=$1", [view.id])).rows[0].confirmation).toBeNull();
    expect((await confirm(v.session, view)).status).toBe(200);
  });
  it("keeps missing Pantry operational failures local with no preview/list success", async () => {
    const v = await seed();
    vi.spyOn(loader, "loadPantryBackend").mockRejectedValue(new Error("synthetic private database detail"));
    const response = await preview(v.session, v.run.id); expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private database");
    expect((await f.pool.query("SELECT id FROM planning_procurement_previews")).rows).toEqual([]);
  });
  it("rejects missing preview-table grants before loading a domain backend", async () => {
    const v = await seed();
    await f.pool.query(`REVOKE INSERT ON planning_procurement_previews FROM ${f.role}`);
    const backend = vi.spyOn(loader, "loadPlanningBackend");
    const response = await preview(v.session, v.run.id);
    expect(response.status).toBe(500); expect(await response.text()).not.toContain("grants"); expect(backend).not.toHaveBeenCalled();
  });
  it("enforces household/identity/CSRF/module access and rejects claimed client stock", async () => {
    const v = await seed(), b = await seed(f.b), view = await getPreview(v);
    expect((await preview(v.session, b.run.id)).status).toBe(404);
    expect((await confirm(b.session, view)).status).toBe(404);
    expect((await previewRoute.POST(await request(v.session, "/api/planning/x", { expected_revision: 1 }, { "X-Monura-CSRF": "wrong" }), params(v.run.id))).status).toBe(403);
    expect((await preview(v.session, v.run.id, 1, { stock: { quantity: 999 } })).status).toBe(400);
    const planningOnly = await login(f.c, "planning-only");
    const backend = vi.spyOn(loader, "loadPantryBackend");
    expect((await preview(planningOnly, randomUUID())).status).toBe(404); expect(backend).not.toHaveBeenCalled();
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=false WHERE household_id=$1 AND module_id='pantry'", [f.a]);
    expect((await confirm(v.session, view)).status).toBe(404);
  });
  it("protects generated amounts/deletion and resolves cancel/reopen/target-list lifecycle", async () => {
    const v = await seed(); await confirm(v.session, await getPreview(v));
    const item = (await s(context => planning.getShoppingList(context, v.list.id)))!.items[0];
    await expect(s(context => planning.updateShoppingListItem(context, item.id, { amount: "1" }))).rejects.toThrow("preview");
    await expect(s(context => planning.deleteShoppingListItem(context, item.id))).rejects.toThrow("preview");
    await expect(s(context => planning.finishProcurementRun(context, v.run.id, { expected_revision: 2, inventory_reconciled: true }, "closed"))).rejects.toThrow("open generated");
    const second = await s(context => planning.createShoppingList(context, { name: "Other" }));
    expect((await runRoute.PATCH(await http(v.session,"/api/planning/x","PATCH",{expected_revision:2,shopping_list_id:second.id}),params(v.run.id))).status).toBe(409);
    await s(context => planning.updateShoppingListItem(context, item.id, { is_checked: true }));
    const view = await getPreview(v, 3, { purchase_decisions: [{ shopping_item_id: item.id, decision: "purchased_not_stocked", quantity: "0" }] });
    await confirm(v.session, view);
    await expect(s(context => planning.updateShoppingListItem(context, item.id, { is_checked: false }))).rejects.toThrow("Another open");
    await s(context => planning.finishProcurementRun(context, v.run.id, { expected_revision: 4, remove_open_generated: true }, "cancelled"));
    const items = (await s(context => planning.getShoppingList(context, v.list.id)))!.items;
    expect(items).toHaveLength(1); expect(items[0].isChecked).toBe(true);
    expect((await s(context => planning.updateShoppingListItem(context, item.id, { is_checked: false })))!.isChecked).toBe(false);
  });
});
