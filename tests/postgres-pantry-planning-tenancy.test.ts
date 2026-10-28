import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as pantry from "@/lib/server/modules/pantry/service";
import * as planning from "@/lib/server/modules/planning/service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { getAuthorizedHouseholdManifest } from "@/lib/server/households/session-access";
import * as itemsRoute from "@/app/api/items/route";
import * as itemRoute from "@/app/api/items/[id]/route";
import { POST as adjustRoute } from "@/app/api/items/[id]/adjust/route";
import * as zonesRoute from "@/app/api/zones/route";
import * as zoneRoute from "@/app/api/zones/[id]/route";
import * as standardsRoute from "@/app/api/pantry-standard-items/route";
import * as standardRoute from "@/app/api/pantry-standard-items/[id]/route";
import { GET as overviewRoute } from "@/app/api/overview/route";
import * as listsRoute from "@/app/api/shopping-lists/route";
import * as listRoute from "@/app/api/shopping-lists/[id]/route";
import { POST as listItemsRoute } from "@/app/api/shopping-lists/[id]/items/route";
import * as shoppingItemRoute from "@/app/api/shopping-items/[id]/route";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
const zonePayload = { name: "Kitchen", floor: "", room: "", details: "", acceptance_mode: "universal" };
const standardPayload = { name: "Rice", category: "Pantry", unit: "kg" };

describeWithPostgres("Pantry and Planning household isolation on PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(); });
  beforeEach(async () => { for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterAll(async () => { for (const id of sessions) removeSession(id); await f?.close(); });
  const p = <T>(household: string, work: (context: HouseholdContext) => Promise<T>) => f.run(household, "pantry", work);
  const s = <T>(household: string, work: (context: HouseholdContext) => Promise<T>) => f.run(household, "planning", work);
  async function seed(household: string, quantity = 1) {
    const inventory = await p(household, async context => {
      const zone = await pantry.createZone(context, zonePayload);
      const standard = await pantry.createStandardItem(context, standardPayload);
      const item = await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: zone.name,
        quantity, minimum_quantity: 2, best_before: "2020-01-01" });
      return { zone, standard, item };
    });
    const shopping = await s(household, async context => {
      const list = await planning.createShoppingList(context, { name: "Weekly shopping", notes: "" });
      const entry = await planning.createShoppingListItem(context, list.id, { name: "Rice", amount: "2", unit: "kg" });
      return { list, entry: entry! };
    });
    return { ...inventory, ...shopping };
  }
  async function login(subject: string, household?: string) {
    const id = await createSession({ access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600,
      refresh_expires_in: 7200 }, { username: subject, displayName: subject, email: "fixture@example.invalid" },
    { issuer: f.issuer, subject }, "synthetic-nonce");
    sessions.push(id);
    if (household) await selectSessionHousehold(id, household, (await getActiveSession(id)).session!.revision);
    return id;
  }
  async function request(id: string, path: string, method = "GET", payload?: unknown, overrides: Record<string, string> = {}) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(`${origin}${path}`, { method, headers: { cookie: `monura_session=${id}`, origin,
      "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...overrides },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  }
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

  it("allows the same names in A and B and scopes search, warnings, counts and definitions", async () => {
    const a = await seed(f.a), b = await seed(f.b, 5);
    await p(f.a, async context => {
      expect(await pantry.fetchZones(context)).toEqual([a.zone]);
      expect(await pantry.fetchStandardItems(context)).toEqual([a.standard]);
      expect((await pantry.fetchItems(context, { search: "rice", location: "Kitchen", status: "expired" })).map(item => item.id)).toEqual([a.item.id]);
      const overview = await pantry.computeOverview(context, await pantry.fetchItems(context));
      expect(overview.stats).toMatchObject({ totalItems: 1, lowStockItems: 1, expiredItems: 1 });
      expect(overview.alerts.filter(alert => alert.tone === "danger")).toHaveLength(1);
      expect(overview.storageZones).toEqual(["Kitchen"]);
    });
    expect(await s(f.a, context => planning.fetchShoppingLists(context))).toEqual([expect.objectContaining({ id: a.list.id, items: [a.entry], totalItems: 1, pendingItems: 1 })]);
    expect((await s(f.b, context => planning.fetchShoppingLists(context)))[0]).toMatchObject({ id: b.list.id, totalItems: 1, pendingItems: 1 });
    await expect(p(f.a, context => pantry.createZone(context, { ...zonePayload, name: "kitchen" }))).rejects.toThrow();
    await expect(p(f.b, context => pantry.createStandardItem(context, { ...standardPayload, name: "RICE" }))).rejects.toThrow();
  });

  it("keeps propagation, quantity changes, deletes and list cascades inside A", async () => {
    const a = await seed(f.a), b = await seed(f.b, 5);
    await p(f.a, async context => {
      await pantry.updateZone(context, a.zone.id, { name: "New Kitchen" });
      await pantry.updateStandardItem(context, a.standard.id, { name: "Brown rice", unit: "g" });
      await pantry.adjustQuantity(context, a.item.id, 2);
      expect(await pantry.getItem(context, a.item.id)).toMatchObject({ name: "Brown rice", unit: "g", storageZone: "New Kitchen", quantity: 1002 });
      await pantry.deleteItem(context, a.item.id);
      expect(await pantry.deleteStandardItem(context, a.standard.id)).toBe(true);
      expect(await pantry.deleteZone(context, a.zone.id)).toBe(true);
    });
    await s(f.a, async context => {
      await planning.updateShoppingList(context, a.list.id, { name: "Changed" });
      await planning.updateShoppingListItem(context, a.entry.id, { is_checked: true });
      expect((await planning.getShoppingList(context, a.list.id))?.checkedItems).toBe(1);
      expect(await planning.deleteShoppingList(context, a.list.id)).toBe(true);
      expect(await planning.getShoppingListItem(context, a.entry.id)).toBeNull();
    });
    expect(await p(f.b, context => pantry.getItem(context, b.item.id))).toEqual(b.item);
    expect(await p(f.b, context => pantry.getZone(context, b.zone.id))).toEqual(b.zone);
    expect(await p(f.b, context => pantry.getStandardItem(context, b.standard.id))).toEqual(b.standard);
    expect(await s(f.b, context => planning.getShoppingListItem(context, b.entry.id))).toEqual(b.entry);
    expect((await s(f.b, context => planning.getShoppingList(context, b.list.id)))?.pendingItems).toBe(1);
  });

  it("treats foreign IDs as absent across every service and rejects foreign associations", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await p(f.a, async context => {
      expect(await pantry.getItem(context, b.item.id)).toBeNull();
      expect(await pantry.updateItem(context, b.item.id, { quantity: 9 })).toBeNull();
      expect(await pantry.adjustQuantity(context, b.item.id, 9)).toBeNull();
      expect(await pantry.deleteItem(context, b.item.id)).toBe(false);
      expect(await pantry.getZone(context, b.zone.id)).toBeNull();
      expect(await pantry.updateZone(context, b.zone.id, { name: "Foreign" })).toBeNull();
      expect(await pantry.deleteZone(context, b.zone.id)).toBe(false);
      expect(await pantry.getStandardItem(context, b.standard.id)).toBeNull();
      expect(await pantry.updateStandardItem(context, b.standard.id, { name: "Foreign" })).toBeNull();
      expect(await pantry.deleteStandardItem(context, b.standard.id)).toBe(false);
    });
    await expect(p(f.a, context => pantry.updateItem(context, a.item.id, { standard_item_id: b.standard.id }))).rejects.toThrow("standard_item_id");
    await p(f.b, context => pantry.createZone(context, { ...zonePayload, name: "B only" }));
    await expect(p(f.a, context => pantry.updateItem(context, a.item.id, { storage_zone: "B only" }))).rejects.toThrow("storage_zone");
    await s(f.a, async context => {
      expect(await planning.getShoppingList(context, b.list.id)).toBeNull();
      expect(await planning.updateShoppingList(context, b.list.id, { name: "Foreign" })).toBeNull();
      expect(await planning.deleteShoppingList(context, b.list.id)).toBe(false);
      expect(await planning.createShoppingListItem(context, b.list.id, { name: "Foreign" })).toBeNull();
      expect(await planning.getShoppingListItem(context, b.entry.id)).toBeNull();
      expect(await planning.updateShoppingListItem(context, b.entry.id, { is_checked: true })).toBeNull();
      expect(await planning.deleteShoppingListItem(context, b.entry.id)).toBe(false);
    });
    expect(await p(f.b, context => pantry.getItem(context, b.item.id))).toEqual(b.item);
    expect(await s(f.b, context => planning.getShoppingListItem(context, b.entry.id))).toEqual(b.entry);
  });

  it("enforces RLS and composite references even for direct SQL without household filters", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await p(f.a, async context => {
      expect((await queryHouseholdDatabase(context, "pantry", "SELECT id FROM items")).rows).toEqual([{ id: a.item.id }]);
      expect((await queryHouseholdDatabase(context, "pantry", "UPDATE items SET quantity = 99 WHERE id = $1", [b.item.id])).rowCount).toBe(0);
    });
    await expect(p(f.a, context => queryHouseholdDatabase(context, "pantry", "UPDATE items SET household_id = $1 WHERE id = $2", [f.b, a.item.id]))).rejects.toMatchObject({ code: "42501" });
    await expect(p(f.a, context => queryHouseholdDatabase(context, "pantry", "UPDATE items SET standard_item_id = $1 WHERE id = $2", [b.standard.id, a.item.id]))).rejects.toMatchObject({ code: "23503" });
    await expect(s(f.a, context => queryHouseholdDatabase(context, "planning", "UPDATE shopping_list_items SET shopping_list_id = $1 WHERE id = $2", [b.list.id, a.entry.id]))).rejects.toMatchObject({ code: "23503" });
    // Composite constraints also protect maintenance/import writes with BYPASSRLS.
    await expect(f.pool.query("UPDATE items SET standard_item_id = $1 WHERE id = $2", [b.standard.id, a.item.id])).rejects.toMatchObject({ code: "23503" });
    await expect(f.pool.query("UPDATE shopping_list_items SET shopping_list_id = $1 WHERE id = $2", [b.list.id, a.entry.id])).rejects.toMatchObject({ code: "23503" });
  });

  it("requires membership for A-only, B-only and admins and uses the effective household manifest", async () => {
    await seed(f.a); await seed(f.b);
    expect(await f.run(f.a, "pantry", context => pantry.fetchItems(context), "a-only")).toHaveLength(1);
    expect(await f.run(f.b, "pantry", context => pantry.fetchItems(context), "b-only")).toHaveLength(1);
    for (const [household, subject] of [[f.b, "a-only"], [f.a, "b-only"], [f.a, "admin"]]) {
      await expect(f.run(household, "pantry", context => pantry.fetchItems(context), subject)).rejects.toThrow("Not found");
    }
    const manifest = await getAuthorizedHouseholdManifest({ issuer: f.issuer, subject: "planning-only" }, f.c);
    expect(manifest.enabledModuleIds).toEqual(["planning"]);
    expect(manifest.extensions).toEqual([]);
    await expect(f.run(f.c, "pantry", context => pantry.fetchItems(context), "planning-only")).rejects.toThrow("Not found");
    expect(await f.run(f.c, "planning", context => planning.createShoppingList(context, { name: "Weekly shopping" }), "planning-only")).toMatchObject({ name: "Weekly shopping" });
    const both = await getAuthorizedHouseholdManifest({ issuer: f.issuer, subject: "both" }, f.a);
    expect(both.extensions.map(extension => extension.id)).toContain("pantry-planning");
    await f.pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1 AND module_id = 'pantry'", [f.a]);
    await expect(p(f.a, context => pantry.fetchItems(context))).rejects.toThrow("Not found");
    expect((await getAuthorizedHouseholdManifest({ issuer: f.issuer, subject: "both" }, f.a)).extensions).toEqual([]);
    expect(await p(f.b, context => pantry.fetchItems(context))).toHaveLength(1);
  });

  it("serializes concurrent quantity increments and rolls back an entire failed domain transaction", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await Promise.all(Array.from({ length: 6 }, () => p(f.a, context => pantry.adjustQuantity(context, a.item.id, 0.001))));
    expect((await p(f.a, context => pantry.getItem(context, a.item.id)))?.quantity).toBe(1.006);
    await expect(p(f.a, async context => {
      await pantry.updateZone(context, a.zone.id, { name: "Must roll back" });
      await pantry.updateItem(context, a.item.id, { standard_item_id: b.standard.id });
    })).rejects.toThrow();
    expect(await p(f.a, context => pantry.getZone(context, a.zone.id))).toEqual(a.zone);
    expect((await p(f.a, context => pantry.getItem(context, a.item.id)))?.storageZone).toBe("Kitchen");
  });

  it("serves all collection routes privately and denies foreign IDs in every route family", async () => {
    const a = await seed(f.a), b = await seed(f.b), id = await login("a-only");
    for (const [path, handler, key, expectedId] of [
      ["/api/items?search=rice", itemsRoute.GET, "items", a.item.id], ["/api/zones", zonesRoute.GET, "zones", a.zone.id],
      ["/api/pantry-standard-items", standardsRoute.GET, "items", a.standard.id], ["/api/shopping-lists", listsRoute.GET, "lists", a.list.id]
    ] as const) {
      const response = await handler(await request(id, path));
      expect(response.status).toBe(200); expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect((await response.json())[key].map((value: { id: number }) => value.id)).toEqual([expectedId]);
    }
    const overview = await overviewRoute(await request(id, "/api/overview"));
    expect((await overview.json()).stats.totalItems).toBe(1);
    for (const [path, handler, foreignId, payload] of [
      ["/api/items", itemRoute.PUT, b.item.id, { quantity: 8 }], ["/api/items", itemRoute.DELETE, b.item.id, undefined],
      ["/api/items", adjustRoute, b.item.id, { delta: 8 }], ["/api/zones", zoneRoute.PUT, b.zone.id, { name: "Foreign" }],
      ["/api/zones", zoneRoute.DELETE, b.zone.id, undefined], ["/api/pantry-standard-items", standardRoute.PUT, b.standard.id, { name: "Foreign" }],
      ["/api/pantry-standard-items", standardRoute.DELETE, b.standard.id, undefined],
      ["/api/shopping-lists", listRoute.PUT, b.list.id, { name: "Foreign" }], ["/api/shopping-lists", listRoute.DELETE, b.list.id, undefined],
      ["/api/shopping-lists", listItemsRoute, b.list.id, { name: "Foreign" }], ["/api/shopping-items", shoppingItemRoute.PUT, b.entry.id, { is_checked: true }],
      ["/api/shopping-items", shoppingItemRoute.DELETE, b.entry.id, undefined]
    ] as const) {
      const method = handler === adjustRoute || handler === listItemsRoute ? "POST" : payload === undefined ? "DELETE" : "PUT";
      expect((await handler(await request(id, `${path}/${foreignId}`, method, payload), params(foreignId))).status).toBe(404);
    }
    expect(await p(f.b, context => pantry.getItem(context, b.item.id))).toEqual(b.item);
    expect(await s(f.b, context => planning.getShoppingListItem(context, b.entry.id))).toEqual(b.entry);
  });

  it("rejects a quick adjustment made from a stale catalog unit through HTTP", async () => {
    const a = await seed(f.a), id = await login("a-only");
    await p(f.a, context => pantry.updateStandardItem(context, a.standard.id, { unit: "g" }));
    const response = await adjustRoute(await request(id, `/api/items/${a.item.id}/adjust`, "POST", {
      delta: 0.25, expected_unit: "kg"
    }), params(a.item.id));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect((await response.json()).error).toContain("Item unit changed");
    expect(await p(f.a, context => pantry.getItem(context, a.item.id))).toMatchObject({ quantity: 1000, unit: "g" });
  });

  it("rejects missing/stale context, CSRF and foreign origin before writes and pins household switching", async () => {
    const id = await login("both", f.a);
    for (const headers of [{ "X-Monura-Context": "" }, { "X-Monura-Context": "stale" }]) {
      expect((await listsRoute.POST(await request(id, "/api/shopping-lists", "POST", { name: "Rejected" }, headers))).status).toBe(409);
    }
    for (const headers of [{ "X-Monura-CSRF": "wrong" }, { origin: "https://foreign.invalid" }] as Record<string, string>[]) {
      expect((await listsRoute.POST(await request(id, "/api/shopping-lists", "POST", { name: "Rejected" }, headers))).status).toBe(403);
    }
    const stale = await request(id, "/api/shopping-lists", "POST", { name: "Old context" });
    await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision);
    expect((await listsRoute.POST(stale)).status).toBe(409);
    const forged = await listsRoute.POST(await request(id, "/api/shopping-lists", "POST", { name: "Forged", household_id: f.a }));
    expect(forged.status).toBe(400);
    const created = await listsRoute.POST(await request(id, "/api/shopping-lists", "POST", { name: "B list" }));
    expect(created.status).toBe(201);
    expect(await s(f.a, context => planning.fetchShoppingLists(context))).toEqual([]);
    expect(await s(f.b, context => planning.fetchShoppingLists(context))).toHaveLength(1);
    await f.pool.query("UPDATE monura_household_memberships SET is_active = FALSE WHERE identity_id = $1 AND household_id = $2", [f.identities.both, f.b]);
    expect((await listsRoute.GET(await request(id, "/api/shopping-lists"))).status).toBe(409);
    expect((await f.run(f.b, "planning", context => planning.fetchShoppingLists(context), "b-only")).length).toBe(1);
  });
});
