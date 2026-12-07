import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postgresRecipesFixture } from "./helpers/postgres-recipes-fixture";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as planning from "@/lib/server/modules/planning/service";
import * as recipes from "@/lib/server/modules/recipes/service";
import * as bookings from "@/lib/server/modules/pantry/booking-service";
import * as loaders from "@/lib/server/module-backend-loader";
import * as contexts from "@/lib/server/households/context";
import * as purchases from "@/app/api/planning/stock-bookings/route";
import * as cooking from "@/app/api/recipes/stock-bookings/route";
import * as history from "@/app/api/pantry/stock-bookings/route";
import * as bookingRoute from "@/app/api/pantry/stock-bookings/[id]/route";
import * as reverseRoute from "@/app/api/pantry/stock-bookings/[id]/reverse/route";
import * as links from "@/app/api/recipes/ingredients/[id]/pantry-link/route";
import * as meals from "@/app/api/recipes/meals/route";
import type { StockBookingConfirmation, StockBookingEvent, StockBookingKind, StockBookingWorkspace } from "@/lib/stock-bookings";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import { withRecipesIntegration } from "@/lib/server/integrations/recipes";
import type { StockBookingSourceProof } from "@/lib/server/integrations/stock-booking-proofs";

const suite = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
suite("confirmed physical stock bookings with real owner transactions", () => {
  let f: Awaited<ReturnType<typeof postgresRecipesFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresRecipesFixture(["pantry", "recipes", "planning"], "runtime"); });
  beforeEach(async () => { await f.reset(); });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { sessions.forEach(removeSession); await f?.close(); });
  const run = <T>(owner: "pantry" | "recipes" | "planning", work: (c: contexts.HouseholdContext) => Promise<T>, hh = f.a) => f.run(hh, owner, work);
  async function login(hh = f.a, subject = "both") {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 }, { username: subject, displayName: "Synthetic", email: "synthetic@example.invalid" }, { issuer: f.issuer, subject }, "synthetic");
    sessions.push(id); await selectSessionHousehold(id, hh, (await getActiveSession(id)).session!.revision); return id;
  }
  async function request(id: string, path: string, method = "GET", data?: unknown, headers = {}) {
    const s = (await getActiveSession(id)).session!, origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    return new NextRequest(origin + path, { method, headers: { cookie: `monura_session=${id}`, origin, "content-type": "application/json", "X-Monura-Context": s.revision, "X-Monura-CSRF": s.csrfToken, ...headers }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  }
  async function seed() {
    const id = await login();
    const standard = await run("pantry", c => pantry.createStandardItem(c, { name: "Rice", unit: "g", category: "Pantry" }));
    const zone = await run("pantry", c => pantry.createZone(c, { name: "Shelf" }));
    const item = await run("pantry", c => pantry.createItem(c, { standard_item_id: standard.id, storage_zone: zone.name, quantity: 1000 }));
    const list = await run("planning", c => planning.createShoppingList(c, { name: "Weekly" }));
    const purchase = (await run("planning", c => planning.createShoppingListItem(c, list.id, { name: "Rice", amount: "1", unit: "kg", is_checked: true })))!;
    const ingredient = await run("recipes", c => recipes.createIngredient(c, { name: "Different name", unit: "g" }));
    const recipe = await run("recipes", c => recipes.createRecipe(c, { title: "Rice bowl", base_servings: "2", ingredients: [{ ingredient_id: ingredient.id, quantity: "300", unit: "g" }] }));
    expect((await links.PUT(await request(id, "/api/recipes/ingredients/x/pantry-link", "PUT", { expected_revision: 1, standard_item_id: standard.id, reference_id: standard.referenceId }), params(ingredient.id))).status).toBe(200);
    const response = await meals.POST(await request(id, "/api/recipes/meals", "POST", { recipe_id: recipe.id, scheduled_on: "2026-12-07", target_servings: "2" }));
    expect(response.status).toBe(201); const meal = (await response.json()).meal;
    return { id, standard, zone, item, list, purchase, ingredient, recipe, meal };
  }
  async function workspace(id: string, kind: StockBookingKind) {
    const response = await (kind === "purchase" ? purchases : cooking).GET(await request(id, kind === "purchase" ? "/api/planning/stock-bookings" : "/api/recipes/stock-bookings?from=2026-12-07&to=2026-12-13"));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    return (await response.json()).workspace as StockBookingWorkspace;
  }
  async function input(s: Awaited<ReturnType<typeof seed>>, kind: StockBookingKind, quantity = "300") {
    const w = await workspace(s.id, kind), source = w.sources[0];
    return { operation_id: randomUUID(), source_id: source.id, expected_source_fingerprint: source.fingerprint, confirmed: true,
      lines: [{ item_id: s.item.id, expected_fingerprint: w.items[0].fingerprint, quantity, unit: "g", ...(kind === "cooking" ? { ingredient_id: s.ingredient.id } : {}) }], skipped: [], reason: "Synthetic confirmation" } satisfies StockBookingConfirmation;
  }
  const post = async (s: { id: string }, kind: StockBookingKind, body: unknown) => (kind === "purchase" ? purchases : cooking).POST(await request(s.id, `/api/${kind === "purchase" ? "planning" : "recipes"}/stock-bookings`, "POST", body));
  const quantity = async (id: number) => (await run("pantry", c => pantry.getItem(c, id)))!.quantity;

  it("upgrades Pantry v4 without rewriting stock and atomically rolls back a failed v5 publication", async () => {
    const s = await seed();
    const original = (await f.pool.query("SELECT * FROM items ORDER BY id")).rows;
    await f.pool.query("DROP TABLE pantry_stock_booking_events,pantry_stock_bookings");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='pantry' AND version=5");
    await f.pool.query("CREATE FUNCTION synthetic_fail_v5() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic v5 failure'; END $$");
    await f.pool.query("CREATE TRIGGER synthetic_fail_v5 BEFORE INSERT ON monura_module_migrations FOR EACH ROW WHEN(NEW.module_id='pantry' AND NEW.version=5) EXECUTE FUNCTION synthetic_fail_v5()");
    resetModuleDatabaseReadinessForTesting("pantry");
    await expect(ensureDatabase(["pantry"])).rejects.toThrow("synthetic v5 failure");
    expect((await f.pool.query("SELECT to_regclass('pantry_stock_bookings') AS name")).rows[0].name).toBeNull();
    expect((await f.pool.query("SELECT * FROM items ORDER BY id")).rows).toEqual(original);
    await f.pool.query("DROP TRIGGER synthetic_fail_v5 ON monura_module_migrations");
    resetModuleDatabaseReadinessForTesting("pantry"); await ensureDatabase(["pantry"]); await f.grant();
    expect(await quantity(s.item.id)).toBe(1000);
    expect((await f.pool.query("SELECT * FROM items ORDER BY id")).rows).toEqual(original);
  });
  it.each([
    "ALTER TABLE pantry_stock_booking_events DISABLE ROW LEVEL SECURITY",
    "ALTER TABLE pantry_stock_bookings DISABLE TRIGGER monura_pantry_booking_immutable",
    "CREATE OR REPLACE FUNCTION monura_pantry_booking_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",
    "DROP INDEX idx_pantry_stock_booking_source; CREATE UNIQUE INDEX idx_pantry_stock_booking_source ON pantry_stock_bookings(household_id,source_kind,source_key) WHERE false",
    "ALTER TABLE pantry_stock_booking_events DROP CONSTRAINT pantry_stock_booking_events_revision_check"
  ])("rejects a weakened v5 schema: %s", async sql => {
    await f.pool.query(sql); resetModuleDatabaseReadinessForTesting("pantry");
    await expect(ensureDatabase(["pantry"])).rejects.toThrow("Schema drift");
  });

  it("books only explicit purchase confirmation and replays the exact receipt after source deletion", async () => {
    const s = await seed(), body = await input(s, "purchase", "125.125");
    expect(await quantity(s.item.id)).toBe(1000); // Checkmark and workspace are reads.
    const first = await post(s, "purchase", body); expect(first.status, JSON.stringify(await first.clone().json())).toBe(201);
    const original = (await first.json()).result.event;
    await run("planning", c => planning.deleteShoppingListItem(c, s.purchase.id));
    const replay = await post(s, "purchase", body); expect(replay.status).toBe(200);
    expect((await replay.json()).result).toMatchObject({ event: original, replayed: true });
    expect(await quantity(s.item.id)).toBe(1125.125);
    expect((await post(s, "purchase", { ...body, reason: "Changed retry" })).status).toBe(409);
    expect((await f.pool.query("SELECT count(*)::int AS n FROM pantry_stock_booking_events")).rows[0].n).toBe(1);
  });
  it("serializes identical retries and refuses a second operation for one occurrence", async () => {
    const s = await seed(), body = await input(s, "purchase");
    expect((await Promise.all([post(s, "purchase", body), post(s, "purchase", body)])).map(r => r.status).sort()).toEqual([200, 201]);
    const fresh = await input(s, "purchase");
    expect((await post(s, "purchase", fresh)).status).toBe(409);
    expect(await quantity(s.item.id)).toBe(1300);
  });
  it("allows purchases without Recipes and cooking without Planning", async () => {
    const s = await seed();
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    expect((await post(s, "purchase", await input(s, "purchase"))).status).toBe(201);
    process.env.MONURA_ENABLED_MODULES = "pantry,recipes";
    expect((await post(s, "cooking", await input(s, "cooking"))).status).toBe(201);
    expect(await quantity(s.item.id)).toBe(1000);
  });
  it("requires exact source and stock fingerprints, explicit confirmation and strict input", async () => {
    const s = await seed(), body = await input(s, "purchase");
    expect((await post(s, "purchase", { ...body, confirmed: false })).status).toBe(400);
    expect((await post(s, "purchase", { ...body, unexpected: true })).status).toBe(400);
    await run("planning", c => planning.updateShoppingListItem(c, s.purchase.id, { amount: "2" }));
    expect((await post(s, "purchase", body)).status).toBe(409);
    const fresh = await input(s, "purchase");
    await run("pantry", c => pantry.updateItem(c, s.item.id, { quantity: 999 }));
    expect((await post(s, "purchase", fresh)).status).toBe(409);
    expect(await quantity(s.item.id)).toBe(999);
    expect((await f.pool.query("SELECT count(*)::int AS n FROM pantry_stock_bookings")).rows[0].n).toBe(0);
  });
  it("splits a purchase into an existing position and an explicitly identified new lot", async () => {
    const s = await seed(), body = await input(s, "purchase", "100");
    const response = await post(s, "purchase", { ...body, lines: [...body.lines, { new_position: { standard_item_id: s.standard.id, reference_id: s.standard.referenceId, zone_id: s.zone.id, best_before: "2027-01-01" }, quantity: "0.25", unit: "kg" }] });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    expect((await run("pantry", c => pantry.fetchItems(c))).sort((a, b) => a.id - b.id).map(i => [i.quantity, i.bestBefore])).toEqual([[1100, null], [250, "2027-01-01"]]);
    expect((await run("planning", c => planning.getShoppingListItem(c, s.purchase.id)))?.amount).toBe("1");
  });
  it("rejects competing cooking consumption rather than making stock negative", async () => {
    const s = await seed();
    await meals.POST(await request(s.id, "/api/recipes/meals", "POST", { recipe_id: s.recipe.id, scheduled_on: "2026-12-08", target_servings: "2" }));
    const body = await input(s, "cooking", "700"), w = await workspace(s.id, "cooking"), second = w.sources.find(source => source.id !== body.source_id)!;
    const responses = await Promise.all([post(s, "cooking", body), post(s, "cooking", { ...body, operation_id: randomUUID(), source_id: second.id, expected_source_fingerprint: second.fingerprint })]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]); expect(await quantity(s.item.id)).toBe(300);
    const current = await input(s, "cooking", "700");
    const failed = w.sources.find(source => source.id !== (responses[0].status === 201 ? body.source_id : second.id))!;
    expect((await post(s, "cooking", { ...current, source_id: failed.id, expected_source_fingerprint: failed.fingerprint })).status).toBe(409);
    expect((await f.pool.query("SELECT count(*)::int AS n FROM pantry_stock_bookings")).rows[0].n).toBe(1);
  });
  it("refuses name-only identity and requires a reason for every omission", async () => {
    const s = await seed(), body = await input(s, "cooking");
    const free = await run("pantry", c => pantry.createItem(c, { name: "Different name", category: "Pantry", storage_zone: s.zone.name, quantity: 1000, unit: "g" }));
    const w = await workspace(s.id, "cooking");
    expect((await post(s, "cooking", { ...body, lines: [{ ...body.lines[0], item_id: free.id, expected_fingerprint: w.items.find(i => i.id === free.id)!.fingerprint }] })).status).toBe(400);
    expect((await post(s, "cooking", { ...body, lines: [], skipped: [] })).status).toBe(400);
    expect((await post(s, "cooking", { ...body, lines: [], skipped: [{ ingredient_id: s.ingredient.id, reason: "" }] })).status).toBe(400);
    const response = await post(s, "cooking", { ...body, lines: [], skipped: [{ ingredient_id: s.ingredient.id, reason: "Used a separately purchased portion" }] });
    expect(response.status).toBe(201); expect(await quantity(s.item.id)).toBe(1000);
  });
  it("rolls back stock, new lots and source markers when appending the receipt fails", async () => {
    const s = await seed(), body = await input(s, "purchase");
    await f.pool.query("CREATE FUNCTION synthetic_booking_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic unavailable'; END $$");
    await f.pool.query("CREATE TRIGGER synthetic_booking_failure BEFORE INSERT ON pantry_stock_booking_events FOR EACH ROW EXECUTE FUNCTION synthetic_booking_failure()");
    const response = await post(s, "purchase", { ...body, lines: [{ new_position: { standard_item_id: s.standard.id, reference_id: s.standard.referenceId, zone_id: s.zone.id, best_before: null }, quantity: "100", unit: "g" }] });
    expect(response.status).toBe(503);
    expect((await run("pantry", c => pantry.fetchItems(c)))).toHaveLength(1); expect(await quantity(s.item.id)).toBe(1000);
    expect((await f.pool.query("SELECT count(*)::int AS n FROM pantry_stock_bookings")).rows[0].n).toBe(0);
    await f.pool.query("DROP TRIGGER synthetic_booking_failure ON pantry_stock_booking_events");
    expect((await post(s, "purchase", body)).status).toBe(201);
  });
  it("appends exact replacement corrections and replayable reversals using Pantry alone", async () => {
    const s = await seed(), body = await input(s, "cooking");
    const result = (await (await post(s, "cooking", body)).json()).result;
    process.env.MONURA_ENABLED_MODULES = "pantry";
    const w = (await (await history.GET(await request(s.id, "/api/pantry/stock-bookings"))).json()).workspace;
    const correction = { operation_id: randomUUID(), expected_revision: 1, confirmed: true, reason: "Actually used 125.125g", lines: [{ ...body.lines[0], quantity: "125.125", expected_fingerprint: w.items[0].fingerprint }], skipped: [] };
    const correct = () => request(s.id, "/api/pantry/stock-bookings/x", "PUT", correction).then(r => bookingRoute.PUT(r, params(result.booking.id)));
    expect((await correct()).status).toBe(200); expect((await correct()).status).toBe(200); expect(await quantity(s.item.id)).toBe(874.875);
    const reversal = { operation_id: randomUUID(), expected_revision: 2, confirmed: true, reason: "Meal was not cooked after all" };
    const reverse = () => request(s.id, "/api/pantry/stock-bookings/x/reverse", "POST", reversal).then(r => reverseRoute.POST(r, params(result.booking.id)));
    expect((await reverse()).status).toBe(200); expect((await reverse()).status).toBe(200); expect(await quantity(s.item.id)).toBe(1000);
    expect((await run("pantry", c => bookings.getStockBooking(c, result.booking.id)))?.events.map(e => e.action)).toEqual(["post", "correct", "reverse"]);
    expect((await request(s.id, "/api/pantry/stock-bookings/x", "PUT", { ...correction, operation_id: randomUUID() }).then(r => bookingRoute.PUT(r, params(result.booking.id)))).status).toBe(409);
  });
  it("refuses reversal of already spent purchases and corrections after original lot deletion", async () => {
    const s = await seed(), body = await input(s, "purchase");
    const { result } = await (await post(s, "purchase", body)).json();
    await run("pantry", c => pantry.updateItem(c, s.item.id, { quantity: 50 }));
    const reversal = { operation_id: randomUUID(), expected_revision: 1, confirmed: true, reason: "Return" };
    expect((await reverseRoute.POST(await request(s.id, "/api/pantry/stock-bookings/x/reverse", "POST", reversal), params(result.booking.id))).status).toBe(409);
    expect(await quantity(s.item.id)).toBe(50);
    await run("pantry", c => pantry.deleteItem(c, s.item.id));
    expect((await reverseRoute.POST(await request(s.id, "/api/pantry/stock-bookings/x/reverse", "POST", reversal), params(result.booking.id))).status).toBe(409);
    expect((await run("pantry", c => bookings.getStockBooking(c, result.booking.id)))?.current.revision).toBe(1);
  });
  it("serializes competing corrections and compensates exactly after catalog unit conversion", async () => {
    const s = await seed(), body = await input(s, "purchase");
    const { result } = await (await post(s, "purchase", body)).json();
    await run("pantry", c => pantry.updateStandardItem(c, s.standard.id, { unit: "kg" }));
    const w = await workspace(s.id, "purchase");
    const correction = { operation_id: randomUUID(), expected_revision: 1, confirmed: true, reason: "Actual delivery", lines: [{ ...body.lines[0], quantity: "125", expected_fingerprint: w.items[0].fingerprint }], skipped: [] };
    const correct = (data: unknown) => request(s.id, "/api/pantry/stock-bookings/x", "PUT", data).then(r => bookingRoute.PUT(r, params(result.booking.id)));
    const responses = await Promise.all([correct(correction), correct({ ...correction, operation_id: randomUUID() })]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]); expect(await quantity(s.item.id)).toBe(1.125);
    const reversal = { operation_id: randomUUID(), expected_revision: 2, confirmed: true, reason: "Returned" };
    expect((await reverseRoute.POST(await request(s.id, "/api/pantry/stock-bookings/x/reverse", "POST", reversal), params(result.booking.id))).status).toBe(200);
    expect(await quantity(s.item.id)).toBe(1);
    const firstPage = (await (await bookingRoute.GET(await request(s.id, "/api/pantry/stock-bookings/x?before_revision=3"), params(result.booking.id))).json()).booking;
    expect(firstPage.events.map((e: StockBookingEvent) => e.revision)).toEqual([1, 2]); expect(firstPage.current.revision).toBe(3);
  });
  it("rejects forged proofs, foreign sources and implicit package conversions without writes", async () => {
    const s = await seed(), body = await input(s, "purchase");
    const requestForProof = await request(s.id, "/api/planning/stock-bookings", "POST", body);
    await expect(withRecipesIntegration(requestForProof, "stock-purchase", steps => steps.pantry(async c => {
      await bookings.confirmStockBooking(c, "purchase", body, {} as StockBookingSourceProof);
      throw new Error("must not reach");
    }, "write"))).rejects.toThrow("context");
    const foreignList = await run("planning", c => planning.createShoppingList(c, { name: "B only" }), f.b);
    const foreign = (await run("planning", c => planning.createShoppingListItem(c, foreignList.id, { name: "Foreign", is_checked: true }), f.b))!;
    expect((await post(s, "purchase", { ...body, source_id: String(foreign.id) })).status).toBe(409);
    expect((await post(s, "purchase", { ...body, lines: [{ ...body.lines[0], unit: "pack" }] })).status).toBe(400);
    expect(await quantity(s.item.id)).toBe(1000);
  });
  it("keeps immutable, RLS-isolated history and rejects cross-owner executor use", async () => {
    const s = await seed(); const { result } = await (await post(s, "purchase", await input(s, "purchase"))).json();
    for (const table of ["pantry_stock_bookings", "pantry_stock_booking_events"]) {
      await expect(f.pool.query(`DELETE FROM ${table}`)).rejects.toMatchObject({ code: "23514" });
      await expect(f.pool.query(`UPDATE ${table} SET created_at='changed'`)).rejects.toMatchObject({ code: "23514" });
    }
    expect(await run("pantry", c => bookings.getStockBooking(c, result.booking.id), f.b)).toBeNull();
    await expect(run("pantry", c => contexts.queryHouseholdDatabase(c, "pantry", "INSERT INTO pantry_stock_bookings(household_id,id,source_kind,source_key,source_snapshot,created_at) VALUES($1,$2,'purchase','foreign','{}','synthetic')", [f.b, randomUUID()]))).rejects.toMatchObject({ code: "42501" });
    await expect(run("recipes", c => bookings.stockBookingWorkspace(c))).rejects.toThrow("context");
    const admin = await login(f.a, "admin").catch(() => null); expect(admin).toBeNull();
  });
  it("fails before loading backends on disabled modules, wrong CSRF or missing grants", async () => {
    const s = await seed(), body = await input(s, "purchase"), spy = vi.spyOn(loaders, "loadPantryBookingBackend");
    process.env.MONURA_ENABLED_MODULES = "planning";
    expect((await post(s, "purchase", body)).status).toBe(404); expect(spy).not.toHaveBeenCalled();
    process.env.MONURA_ENABLED_MODULES = "planning,pantry,recipes";
    expect((await purchases.POST(await request(s.id, "/api/planning/stock-bookings", "POST", body, { "X-Monura-CSRF": "wrong" }))).status).toBe(403); expect(spy).not.toHaveBeenCalled();
    await f.pool.query("DELETE FROM monura_household_modules WHERE household_id=$1 AND module_id='pantry'", [f.a]);
    expect((await post(s, "purchase", body)).status).toBe(404); expect(spy).not.toHaveBeenCalled();
  });
  it.each(["switch", "revoke"])("rechecks live access after the source step (%s)", async mode => {
    const s = await seed(), body = await input(s, "purchase"), original = contexts.withHouseholdTransaction;
    let changed = false;
    vi.spyOn(contexts, "withHouseholdTransaction").mockImplementation(async (...args: Parameters<typeof original>) => {
      const result = await original(...args);
      if (!changed && args[1] === "planning" && args[4]?.coordination) {
        changed = true;
        if (mode === "switch") await selectSessionHousehold(s.id, f.b, (await getActiveSession(s.id)).session!.revision);
        else await f.pool.query("DELETE FROM monura_household_memberships WHERE household_id=$1 AND identity_id=$2", [f.a, f.identities.both]);
      }
      return result;
    });
    expect([403, 409]).toContain((await post(s, "purchase", body)).status);
    expect((await f.pool.query("SELECT quantity FROM items WHERE id=$1", [s.item.id])).rows[0].quantity).toBe(1000);
    expect((await f.pool.query("SELECT count(*)::int AS n FROM pantry_stock_booking_events")).rows[0].n).toBe(0);
  });
});
