import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as pantry from "@/lib/server/modules/pantry/service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(next => { resolve = next; });
  return { promise, resolve };
}

describeWithPostgres("safe Pantry unit changes on PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  const run = <T>(work: (context: HouseholdContext) => Promise<T>, household?: string) =>
    f.run(household ?? f.a, "pantry", work);

  async function seed(unit = "kg", household?: string) {
    return run(async context => {
      const a = await pantry.createZone(context, { name: "Shelf A" });
      const b = await pantry.createZone(context, { name: "Shelf B" });
      const standard = await pantry.createStandardItem(context, { name: "Rice", unit });
      const first = await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: a.name,
        quantity: 1.269, minimum_quantity: 0.125, notes: "Keep this note", best_before: "2027-01-01" });
      const second = await pantry.createItem(context, { standard_item_id: standard.id, storage_zone: b.name,
        quantity: 0.5, minimum_quantity: 0.25 });
      return { a, b, standard, first, second };
    }, household);
  }

  it("converts all linked quantities and reserve targets without touching another household", async () => {
    const a = await seed(), b = await seed("kg", f.b);
    await run(context => pantry.updateStandardItem(context, a.standard.id, { name: "Brown rice", unit: " G " }));
    await run(async context => {
      expect(await pantry.getStandardItem(context, a.standard.id)).toMatchObject({ name: "Brown rice", unit: "g" });
      expect(await pantry.getItem(context, a.first.id)).toMatchObject({ name: "Brown rice", quantity: 1269,
        minimumQuantity: 125, unit: "g", storageZone: a.a.name, notes: "Keep this note", bestBefore: "2027-01-01" });
      expect(await pantry.getItem(context, a.second.id)).toMatchObject({ quantity: 500, minimumQuantity: 250, unit: "g" });
    });
    expect(await run(context => pantry.getItem(context, b.first.id), f.b)).toEqual(b.first);
    await run(context => pantry.updateStandardItem(context, a.standard.id, { unit: "kg" }));
    expect(await run(context => pantry.getItem(context, a.first.id))).toMatchObject({ quantity: 1.269, minimumQuantity: 0.125, unit: "kg" });
  });

  it("converts individual free items and associations without relabelling numbers", async () => {
    const data = await seed("g");
    const item = await run(context => pantry.createItem(context, { name: "Loose rice", storage_zone: data.a.name,
      quantity: 1, minimum_quantity: 0.25, unit: "kg" }));
    expect(await run(context => pantry.updateItem(context, item.id, { unit: "g" }))).toMatchObject({ quantity: 1000, minimumQuantity: 250, unit: "g" });
    expect(await run(context => pantry.updateItem(context, item.id, { unit: "kg" }))).toMatchObject({ quantity: 1, minimumQuantity: 0.25 });
    expect(await run(context => pantry.updateItem(context, item.id, { standard_item_id: data.standard.id }))).toMatchObject({
      standardItemId: data.standard.id, quantity: 1000, minimumQuantity: 250, unit: "g"
    });
  });

  it("converts submitted source-unit quantities during creation and stale catalog edits", async () => {
    const data = await seed();
    await run(context => pantry.updateStandardItem(context, data.standard.id, { unit: "g" }));
    const created = await run(context => pantry.createItem(context, { standard_item_id: data.standard.id,
      storage_zone: data.a.name, unit: "kg", quantity: 0.5, minimum_quantity: 0.125 }));
    expect(created).toMatchObject({ quantity: 500, minimumQuantity: 125, unit: "g" });
    expect(await run(context => pantry.updateItem(context, data.first.id, { unit: "kg", quantity: 2, minimum_quantity: 0.5 })))
      .toMatchObject({ quantity: 2000, minimumQuantity: 500, unit: "g" });
    await expect(run(context => pantry.createItem(context, { standard_item_id: data.standard.id,
      storage_zone: data.a.name, unit: "pack", quantity: 2 }))).rejects.toThrow("cannot be converted");
  });

  it.each([["kg", "ml"], ["pack", "g"], ["bag", "can"]])("rejects %s → %s and preserves the complete catalog", async (from, to) => {
    const data = await seed(from);
    await expect(run(context => pantry.updateStandardItem(context, data.standard.id, { name: "Must not change", unit: to }))).rejects.toThrow();
    expect(await run(context => pantry.getStandardItem(context, data.standard.id))).toEqual(data.standard);
    expect(await run(context => pantry.getItem(context, data.first.id))).toEqual(data.first);
    expect(await run(context => pantry.getItem(context, data.second.id))).toEqual(data.second);
  });

  it("rejects a lossy minimum before changing any linked item or catalog metadata", async () => {
    const data = await seed("g");
    await run(context => pantry.updateItem(context, data.first.id, { quantity: 1000, minimum_quantity: 250 }));
    await run(context => pantry.updateItem(context, data.second.id, { quantity: 500, minimum_quantity: 0.001 }));
    const original = await run(context => pantry.fetchItems(context));
    await expect(run(context => pantry.updateStandardItem(context, data.standard.id, { name: "Lost precision", unit: "kg" })))
      .rejects.toThrow("lose precision");
    expect(await run(context => pantry.fetchItems(context))).toEqual(original);
    expect(await run(context => pantry.getStandardItem(context, data.standard.id))).toEqual(data.standard);
  });

  it("requires explicit complete target quantities for an incompatible replacement", async () => {
    const data = await seed();
    const item = await run(context => pantry.createItem(context, { name: "Rice bag", storage_zone: data.a.name,
      unit: "pack", quantity: 1, minimum_quantity: 1 }));
    for (const payload of [
      { unit: "g" }, { unit: "g", quantity: 500, minimum_quantity: 100 },
      { unit: "g", quantity: 500, confirm_unit_change: true },
      { unit: "g", quantity: 500, minimum_quantity: 0.0001, confirm_unit_change: true },
      { unit: "g", quantity: 500, minimum_quantity: 100, confirm_unit_change: "true" }
    ]) await expect(run(context => pantry.updateItem(context, item.id, payload))).rejects.toThrow();
    expect(await run(context => pantry.getItem(context, item.id))).toEqual(item);
    expect(await run(context => pantry.updateItem(context, item.id, { unit: "g", quantity: 500,
      minimum_quantity: 100, confirm_unit_change: true }))).toMatchObject({ quantity: 500, minimumQuantity: 100, unit: "g" });
  });

  it("rejects ambiguous compatible overrides and permits an exact converted payload", async () => {
    const data = await seed();
    const item = await run(context => pantry.createItem(context, { name: "Rice", storage_zone: data.a.name,
      unit: "kg", quantity: 1, minimum_quantity: 0.25 }));
    await expect(run(context => pantry.updateItem(context, item.id, { unit: "g", quantity: 1, minimum_quantity: 0.25 })))
      .rejects.toThrow("confirm_unit_change");
    expect(await run(context => pantry.updateItem(context, item.id, { unit: "g", quantity: 1000, minimum_quantity: 250 })))
      .toMatchObject({ quantity: 1000, minimumQuantity: 250, unit: "g" });
  });

  it("preserves free legacy units and existing out-of-range data during unrelated edits", async () => {
    const data = await seed("Basket");
    expect(await run(context => pantry.updateStandardItem(context, data.standard.id, { name: "New basket name" })))
      .toMatchObject({ unit: "Basket" });
    expect(await run(context => pantry.getItem(context, data.first.id))).toMatchObject({ quantity: 1.269, minimumQuantity: 0.125, unit: "Basket" });
    const old = await run(context => pantry.createItem(context, { name: "Historical", storage_zone: data.a.name,
      unit: "g", quantity: 1e13, minimum_quantity: 1 }));
    expect(await run(context => pantry.updateItem(context, old.id, { notes: "Retained" }))).toMatchObject({ quantity: 1e13 });
    await expect(run(context => pantry.updateItem(context, old.id, { unit: "kg" }))).rejects.toThrow();
  });

  it("rolls back a catalog and prior converted rows when a later SQL write fails", async () => {
    const data = await seed();
    await f.pool.query(`CREATE FUNCTION reject_conversion() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.storage_zone = 'Shelf B' AND NEW.unit = 'g' THEN
        RAISE EXCEPTION 'synthetic conversion failure'; END IF; RETURN NEW; END $$`);
    await f.pool.query("CREATE TRIGGER reject_conversion BEFORE UPDATE ON items FOR EACH ROW EXECUTE FUNCTION reject_conversion()");
    await expect(run(context => pantry.updateStandardItem(context, data.standard.id, { name: "Must roll back", unit: "g" })))
      .rejects.toThrow("synthetic conversion failure");
    expect(await run(context => pantry.getStandardItem(context, data.standard.id))).toEqual(data.standard);
    expect(await run(context => pantry.getItem(context, data.first.id))).toEqual(data.first);
    expect(await run(context => pantry.getItem(context, data.second.id))).toEqual(data.second);
  });

  it("rejects stale-unit quick adjustments and retains legacy callers without a hint", async () => {
    const data = await seed();
    await run(context => pantry.updateStandardItem(context, data.standard.id, { unit: "g" }));
    await expect(run(context => pantry.adjustQuantity(context, data.first.id, 0.25, "kg"))).rejects.toThrow("Item unit changed");
    expect(await run(context => pantry.getItem(context, data.first.id))).toMatchObject({ quantity: 1269, unit: "g" });
    expect(await run(context => pantry.adjustQuantity(context, data.first.id, 100, "g"))).toMatchObject({ quantity: 1369 });
    expect(await run(context => pantry.adjustQuantity(context, data.first.id, -100))).toMatchObject({ quantity: 1269 });
  });

  it("serializes conversion with new items, associations and quantity adjustments while leaving B writable", async () => {
    const data = await seed();
    const loose = await run(context => pantry.createItem(context, { name: "Loose", storage_zone: data.a.name,
      quantity: 0.25, minimum_quantity: 0.125, unit: "kg" }));
    const ready = deferred(), release = deferred();
    const conversion = run(async context => {
      await pantry.updateStandardItem(context, data.standard.id, { unit: "g" });
      ready.resolve();
      await release.promise;
    });
    const operations: Promise<unknown>[] = [];
    try {
      await ready.promise;
      operations.push(
        run(context => pantry.createItem(context, { standard_item_id: data.standard.id,
          storage_zone: data.a.name, unit: "kg", quantity: 0.5, minimum_quantity: 0.125 })),
        run(context => pantry.updateItem(context, loose.id, { standard_item_id: data.standard.id })),
        run(context => pantry.adjustQuantity(context, data.first.id, 100))
      );
      // Observe actual PostgreSQL waiting, not an assumed timing window.
      const deadline = Date.now() + 10000;
      while (true) {
        const waiting = await f.admin.query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'advisory'", [f.schema]
        );
        if (Number(waiting.rows[0].count) === 3) break;
        if (Date.now() >= deadline) throw new Error("Concurrent mutations did not reach the household advisory lock.");
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(await run(context => pantry.createZone(context, { name: "B stays writable" }), f.b)).toMatchObject({ name: "B stays writable" });
    } finally {
      release.resolve();
      await Promise.allSettled([conversion, ...operations]);
    }
    await conversion;
    const [created, associated, adjusted] = await Promise.all(operations);
    expect(created).toMatchObject({ unit: "g", quantity: 500, minimumQuantity: 125 });
    expect(associated).toMatchObject({ unit: "g", quantity: 250, minimumQuantity: 125 });
    expect(adjusted).toMatchObject({ unit: "g", quantity: 1369, minimumQuantity: 125 });
    const rows = await run(context => queryHouseholdDatabase(context, "pantry", "SELECT DISTINCT unit FROM items WHERE standard_item_id = $1", [data.standard.id]));
    expect(rows.rows).toEqual([{ unit: "g" }]);
  });
});
