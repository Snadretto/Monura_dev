import { newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildAuthConfig,
  buildAuthorizationUrl,
  buildCodeChallenge,
  buildLogoutUrl,
  buildUserProfile,
  sanitizeNextPath
} from "@/lib/server/auth";
import {
  ensureDatabase,
  type DatabasePool,
  setDatabasePoolForTesting
} from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import {
  createItem,
  createShoppingList,
  createShoppingListItem,
  createZone,
  deleteShoppingList,
  deleteZone,
  fetchItems,
  fetchShoppingLists,
  getItem,
  getShoppingList,
  adjustQuantity,
  updateItem,
  updateShoppingListItem,
  updateZone
} from "@/lib/server/monura-service";

describe("monura service", () => {
  let pool: DatabasePool & { end?: () => Promise<void> };

  beforeEach(async () => {
    const memoryDb = newDb();
    const adapter = memoryDb.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool & { end?: () => Promise<void> };
    setDatabasePoolForTesting(pool);
    await ensureDatabase();
  });

  afterEach(async () => {
    if (pool.end) {
      await pool.end();
    }
    setDatabasePoolForTesting(null);
  });

  async function createTestZone(name: string, overrides: Partial<{ floor: string; room: string; details: string }> = {}) {
    return createZone({
      name,
      floor: overrides.floor || "",
      room: overrides.room || "",
      details: overrides.details || ""
    });
  }

  async function createTestShoppingList(name: string, notes = "") {
    return createShoppingList({ name, notes });
  }

  it("creates items with low-stock and expiring flags", async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await createTestZone("Fridge", { floor: "Ground", room: "Kitchen" });

    const item = await createItem({
      name: "Greek Yogurt",
      category: "Dairy",
      storage_zone: "Fridge",
      quantity: 1,
      unit: "tub",
      minimum_quantity: 2,
      best_before: soon,
      notes: "Breakfast backup"
    });

    expect(item.name).toBe("Greek Yogurt");
    expect(item.isLowStock).toBe(true);
    expect(item.expiryState).toBe("expiring");
  });

  it("filters items by status", async () => {
    const farFuture = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const alreadyExpired = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);

    await createTestZone("Shelf", { floor: "Ground", room: "Pantry" });
    await createTestZone("Fridge", { floor: "Ground", room: "Kitchen" });

    await createItem({
      name: "Pasta",
      category: "Pantry",
      storage_zone: "Shelf",
      quantity: 6,
      unit: "packs",
      minimum_quantity: 2,
      best_before: farFuture
    });

    await createItem({
      name: "Spinach",
      category: "Produce",
      storage_zone: "Fridge",
      quantity: 1,
      unit: "bag",
      minimum_quantity: 1,
      best_before: alreadyExpired
    });

    const expiredItems = await fetchItems({ status: "expired" });
    expect(expiredItems).toHaveLength(1);
    expect(expiredItems[0]?.name).toBe("Spinach");
  });

  it("supports full-text item search across unit and best-before", async () => {
    const bestBefore = new Date(Date.now() + 12 * 86_400_000).toISOString().slice(0, 10);
    await createTestZone("Fridge", { floor: "Ground", room: "Kitchen" });

    await createItem({
      name: "Tomato Passata",
      category: "Prepared",
      storage_zone: "Fridge",
      quantity: 1.5,
      unit: "cartons",
      minimum_quantity: 1,
      best_before: bestBefore,
      notes: "For pasta night"
    });

    const unitMatches = await fetchItems({ search: "carton" });
    const dateMatches = await fetchItems({ search: bestBefore });

    expect(unitMatches).toHaveLength(1);
    expect(unitMatches[0]?.name).toBe("Tomato Passata");
    expect(dateMatches).toHaveLength(1);
    expect(dateMatches[0]?.name).toBe("Tomato Passata");
  });

  it("updates existing items", async () => {
    await createTestZone("Cupboard", { floor: "Ground", room: "Kitchen" });
    const created = await createItem({
      name: "Tomato Soup",
      category: "Prepared",
      storage_zone: "Cupboard",
      quantity: 2,
      unit: "cans",
      minimum_quantity: 1
    });

    const updated = await updateItem(created.id, {
      quantity: 5,
      notes: "Restocked this morning"
    });

    expect(updated?.quantity).toBe(5);
    expect(updated?.notes).toBe("Restocked this morning");
  });

  it("preserves pantry quantities to three decimal places", async () => {
    await createTestZone("Dry Shelf", { floor: "Ground", room: "Pantry" });
    const created = await createItem({
      name: "Flour",
      category: "Pantry",
      storage_zone: "Dry Shelf",
      quantity: 1.269,
      unit: "kg",
      minimum_quantity: 0.125
    });

    expect(created.quantity).toBe(1.269);
    expect(created.minimumQuantity).toBe(0.125);

    const adjusted = await adjustQuantity(created.id, 0.001);
    expect(adjusted?.quantity).toBe(1.27);

    const updated = await updateItem(created.id, { quantity: 1.2349 });
    expect(updated?.quantity).toBe(1.235);
  });

  it("requires items to reference an existing zone", async () => {
    await expect(
      createItem({
        name: "Olive Oil",
        category: "Pantry",
        storage_zone: "New Shelf",
        quantity: 1,
        unit: "bottle",
        minimum_quantity: 1
      })
    ).rejects.toMatchObject({
      message: "storage_zone must match an existing zone."
    });
  });

  it("renames assigned items when a zone name changes", async () => {
    const zone = await createTestZone("Fridge", {
      floor: "Ground",
      room: "Kitchen",
      details: "Left side"
    });

    const item = await createItem({
      name: "Milk",
      category: "Dairy",
      storage_zone: "Fridge",
      quantity: 2,
      unit: "bottles",
      minimum_quantity: 1
    });

    const updatedZone = await updateZone(zone.id, {
      name: "Main Fridge",
      details: "Center shelf"
    });
    const updatedItem = await getItem(item.id);

    expect(updatedZone?.name).toBe("Main Fridge");
    expect(updatedZone?.details).toBe("Center shelf");
    expect(updatedItem?.storageZone).toBe("Main Fridge");
  });

  it("rejects deleting zones that still have assigned items", async () => {
    const zone = await createTestZone("Dry Shelf", { floor: "Ground", room: "Pantry" });
    await createItem({
      name: "Rice",
      category: "Pantry",
      storage_zone: "Dry Shelf",
      quantity: 3,
      unit: "bags",
      minimum_quantity: 1
    });

    await expect(deleteZone(zone.id)).rejects.toMatchObject({
      message: "Zone cannot be deleted while pantry items are assigned to it."
    });
  });

  it("supports flexible shopping list item fields", async () => {
    const shoppingList = await createTestShoppingList("Weekend Grill", "Saturday butcher stop");
    const minimalItem = await createShoppingListItem(shoppingList.id, { name: "Steak" });
    const detailedItem = await createShoppingListItem(shoppingList.id, {
      name: "Potatoes",
      amount: "800",
      unit: "g",
      details: "Firm waxy type",
      notes: "Enough for four people"
    });

    const lists = await fetchShoppingLists();

    expect(lists).toHaveLength(1);
    expect(lists[0]?.name).toBe("Weekend Grill");
    expect(lists[0]?.notes).toBe("Saturday butcher stop");
    expect(lists[0]?.totalItems).toBe(2);
    expect(lists[0]?.pendingItems).toBe(2);
    expect(minimalItem?.amount).toBe("");
    expect(minimalItem?.unit).toBe("");
    expect(detailedItem?.amount).toBe("800");
    expect(detailedItem?.unit).toBe("g");
    expect(detailedItem?.details).toBe("Firm waxy type");
  });

  it("updates shopping item checked state and list counters", async () => {
    const shoppingList = await createTestShoppingList("Weekly run");
    const shoppingItem = await createShoppingListItem(shoppingList.id, {
      name: "Milk",
      amount: "2",
      unit: "pcs"
    });

    const updatedItem = await updateShoppingListItem(shoppingItem!.id, {
      is_checked: true,
      notes: "Semi-skimmed"
    });
    const refreshedList = await getShoppingList(shoppingList.id);

    expect(updatedItem?.isChecked).toBe(true);
    expect(updatedItem?.notes).toBe("Semi-skimmed");
    expect(refreshedList?.checkedItems).toBe(1);
    expect(refreshedList?.pendingItems).toBe(0);
  });

  it("deletes shopping lists cleanly", async () => {
    const shoppingList = await createTestShoppingList("Bulk store");
    await createShoppingListItem(shoppingList.id, {
      name: "Rice",
      amount: "5",
      unit: "kg"
    });

    expect(await deleteShoppingList(shoppingList.id)).toBe(true);
    expect(await fetchShoppingLists()).toEqual([]);
  });

  it("builds auth config and auth URLs", () => {
    const config = buildAuthConfig();
    const authorizationUrl = buildAuthorizationUrl("state-123", buildCodeChallenge("verifier-value"));
    const logoutUrl = buildLogoutUrl("id-token-value");

    expect(config.enabled).toBe(true);
    expect(config.authenticated).toBe(false);
    expect(config.loginUrl).toBe("/auth/login");
    expect(config.logoutUrl).toBe("/auth/logout");
    expect(authorizationUrl).toContain("state=state-123");
    expect(authorizationUrl).toContain("code_challenge=");
    expect(authorizationUrl).toContain("code_challenge_method=S256");
    expect(logoutUrl).toContain("/protocol/openid-connect/logout?");
    expect(logoutUrl).toContain("client_id=monura-web");
    expect(logoutUrl).toContain("id_token_hint=id-token-value");
  });

  it("sanitizes next paths and reads user profiles from id tokens", () => {
    const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        preferred_username: "chef",
        name: "Monura Chef",
        email: "chef@monura.local"
      })
    ).toString("base64url");

    const profile = buildUserProfile({
      id_token: `${header}.${payload}.signature`
    });

    expect(sanitizeNextPath("/alerts")).toBe("/alerts");
    expect(sanitizeNextPath("//evil.example")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath("/auth/logout")).toBe("/");
    expect(profile.username).toBe("chef");
    expect(profile.displayName).toBe("Monura Chef");
    expect(profile.email).toBe("chef@monura.local");
  });
});
