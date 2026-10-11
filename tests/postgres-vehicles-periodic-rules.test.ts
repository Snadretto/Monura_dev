import { newDb } from "pg-mem";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type DatabasePool } from "@/lib/server/db";
import { VEHICLES_MIGRATIONS } from "@/lib/server/modules/vehicles/migrations";
import * as vehicles from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const PERIOD = { entry_kind: "periodic", period_start: "2024-01-01", period_end: "2024-06-30", quantity: 600, total_cost: 150, notes: "Vehicle share of home charging" };
const CHARGE = { occurred_on: "2024-01-31", odometer_km: 1100, energy_type: "electric", quantity: 10, unit: "kwh", total_cost: 5, is_full: true };

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("periodic vehicle electricity (#45)", () => {
  let fixture: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  let pool: DatabasePool;
  beforeAll(async () => { fixture = await postgresPantryPlanningFixture(["vehicles"]); });
  beforeEach(async () => { await fixture.reset(); pool = fixture.pool as unknown as DatabasePool; });
  afterAll(async () => { await fixture?.close();  });
  function bind<Args extends unknown[], Result>(service: (context: HouseholdContext, ...args: Args) => Promise<Result>) {
    return (...args: Args) => fixture.run(fixture.a, "vehicles", context => service(context, ...args));
  }
  const createVehicle = bind(vehicles.createVehicle);
  const createVehicleEnergyEntry = bind(vehicles.createVehicleEnergyEntry);
  const deleteVehicle = bind(vehicles.deleteVehicle);
  const deleteVehicleEnergyEntry = bind(vehicles.deleteVehicleEnergyEntry);
  const getVehicleCostSummary = bind(vehicles.getVehicleCostSummary);
  const getVehicleEnergy = bind(vehicles.getVehicleEnergy);
  const getVehicleFleetSummary = bind(vehicles.getVehicleFleetSummary);
  const getVehicleMileage = bind(vehicles.getVehicleMileage);
  const updateVehicleEnergyEntry = bind(vehicles.updateVehicleEnergyEntry);
  async function vehicle(energyType = "plug_in_hybrid", withBaseline = true) {
    return createVehicle({ name: "Periodic fixture", vehicle_type: "car", energy_type: energyType,
      ...(withBaseline ? { acquisition_date: "2024-01-01", acquisition_odometer_km: 1000 } : {}) });
  }

  it.each(["2024-01-31", "2024-06-30", "2024-12-31"])("stores a period ending %s without an initial odometer or mileage side effects", async (end) => {
    const v = await vehicle("plug_in_hybrid", false);
    const before = await getVehicleMileage(v.id);
    const energy = await createVehicleEnergyEntry(v.id, { ...PERIOD, period_end: end });
    expect(energy).toMatchObject({ hasPeriodicElectricity: true, totalCostRappen: 15000, latestConsumptionPer100Km: null,
      entries: [expect.objectContaining({ entryKind: "periodic", periodStart: "2024-01-01", periodEnd: end,
        occurredOn: end, odometerKm: null, energyType: "electric", quantity: 600, unit: "kwh",
        totalCostRappen: 15000, unitPriceRappen: 25, isFull: false, consumptionPer100Km: null })] });
    expect(await getVehicleMileage(v.id)).toEqual(before);
    expect(await getVehicleCostSummary(v.id)).toMatchObject({ energyCostRappen: 15000, totalCostRappen: 15000, costPerKmRappen: null });
  });

  it("counts electricity and fuel exactly once in vehicle/fleet costs, including corrections and deletion", async () => {
    const v = await vehicle();
    await createVehicleEnergyEntry(v.id, { ...CHARGE, energy_type: "petrol", unit: "l", total_cost: 20 });
    const before = await getVehicleMileage(v.id);
    const period = await createVehicleEnergyEntry(v.id, PERIOD);
    const id = period!.entries.find((entry) => entry.entryKind === "periodic")!.id;
    expect(await getVehicleCostSummary(v.id)).toMatchObject({ energyCostRappen: 17000, trackedDistanceKm: 100, costPerKmRappen: 170 });
    expect(await getVehicleFleetSummary()).toMatchObject({ totalCostRappen: 17000, totalTrackedDistanceKm: 100, costPerKmRappen: 170 });
    const corrected = await updateVehicleEnergyEntry(v.id, id, { quantity: "700.125", total_cost: "200.25", period_end: "2024-05-31" });
    expect(corrected?.entries.find((entry) => entry.id === id)).toMatchObject({ quantity: 700.125, totalCostRappen: 20025, periodEnd: "2024-05-31", occurredOn: "2024-05-31" });
    expect(await getVehicleCostSummary(v.id)).toMatchObject({ totalCostRappen: 22025, costPerKmRappen: 220 });
    expect(await getVehicleMileage(v.id)).toEqual(before);
    expect(await deleteVehicleEnergyEntry(v.id, id)).toBe(true);
    expect(await getVehicleCostSummary(v.id)).toMatchObject({ totalCostRappen: 2000, costPerKmRappen: 20 });
  });

  it.each([
    { period_start: "2024-07-01" }, { period_end: "2024-02-30" }, { period_start: "" },
    { quantity: "" }, { quantity: 0 }, { quantity: -1 }, { quantity: "1.1234" },
    { total_cost: "" }, { total_cost: null }, { total_cost: -1 }, { total_cost: "1.001" },
    { odometer_km: 1000 }, { is_full: true }, { energy_type: "petrol" }, { unit: "l" }
  ])("rejects invalid or single-entry-only values: %j", async (changes) => {
    const v = await vehicle();
    await expect(createVehicleEnergyEntry(v.id, { ...PERIOD, ...changes })).rejects.toThrow();
    expect((await getVehicleEnergy(v.id))?.entries).toEqual([]);
  });

  it("accepts a leap-day period and an explicit zero price for electric vehicles", async () => {
    const v = await vehicle("electric", false);
    expect(await createVehicleEnergyEntry(v.id, { ...PERIOD, period_start: "2024-02-29", period_end: "2024-02-29", total_cost: 0 }))
      .toMatchObject({ totalCostRappen: 0, entries: [expect.objectContaining({ totalCostRappen: 0, quantity: 600 })] });
  });

  it.each(["petrol", "hybrid", "none", "human"])("does not offer periodic electricity to %s vehicles", async (type) => {
    const v = await vehicle(type);
    await expect(createVehicleEnergyEntry(v.id, PERIOD)).rejects.toThrow("plug-in hybrid and electric vehicles");
  });

  it.each(["2024-01-01", "2024-03-15", "2024-06-30"])("blocks individual electricity inside an existing period at %s", async (date) => {
    const v = await vehicle();
    await createVehicleEnergyEntry(v.id, PERIOD);
    await expect(createVehicleEnergyEntry(v.id, { ...CHARGE, occurred_on: date, total_cost: 0 })).rejects.toThrow("overlaps");
    expect((await getVehicleEnergy(v.id))?.entries).toHaveLength(1);
  });

  it.each(["2024-01-01", "2024-03-15", "2024-06-30"])("blocks a period over an existing charge at %s without deleting it", async (date) => {
    const v = await vehicle();
    const before = await createVehicleEnergyEntry(v.id, { ...CHARGE, occurred_on: date });
    await expect(createVehicleEnergyEntry(v.id, PERIOD)).rejects.toThrow("overlaps");
    expect(await getVehicleEnergy(v.id)).toEqual(before);
  });

  it("rejects contained, enclosing and touching periods but allows adjacency and other vehicles", async () => {
    const v = await vehicle();
    await createVehicleEnergyEntry(v.id, PERIOD);
    for (const [start, end] of [["2024-02-01", "2024-02-29"], ["2023-12-01", "2024-12-31"], ["2024-06-30", "2024-07-31"]]) {
      await expect(createVehicleEnergyEntry(v.id, { ...PERIOD, period_start: start, period_end: end })).rejects.toThrow("overlaps");
    }
    const next = await createVehicleEnergyEntry(v.id, { ...PERIOD, period_start: "2024-07-01", period_end: "2024-12-31" });
    expect(next?.entries).toHaveLength(2);
    const other = await vehicle();
    expect((await createVehicleEnergyEntry(other.id, PERIOD))?.entries).toHaveLength(1);
    await expect(updateVehicleEnergyEntry(v.id, next!.entries[0]!.id, { period_start: "2024-06-30" })).rejects.toThrow("overlaps");
    await expect(updateVehicleEnergyEntry(v.id, next!.entries[0]!.id, { period_start: "2025-01-01" })).rejects.toThrow("must not be after");
    expect(await getVehicleEnergy(v.id)).toEqual(next);
  });

  it("validates overlaps when moving a charge or changing its energy type", async () => {
    const v = await vehicle();
    await createVehicleEnergyEntry(v.id, PERIOD);
    let energy = await createVehicleEnergyEntry(v.id, { ...CHARGE, occurred_on: "2024-07-01" });
    const chargeId = energy!.entries[0]!.id;
    await expect(updateVehicleEnergyEntry(v.id, chargeId, { occurred_on: "2024-06-30" })).rejects.toThrow("overlaps");
    energy = await createVehicleEnergyEntry(v.id, { ...CHARGE, energy_type: "petrol", unit: "l" });
    const fuelId = energy!.entries.find((entry) => entry.energyType === "petrol")!.id;
    await expect(updateVehicleEnergyEntry(v.id, fuelId, { energy_type: "electric", unit: "kwh" })).rejects.toThrow("overlaps");
    await expect(updateVehicleEnergyEntry(v.id, fuelId, { entry_kind: "periodic" })).rejects.toThrow("cannot be changed");
    expect(await getVehicleEnergy(v.id)).toEqual(energy);
  });

  it("does not present incomplete electricity as full-fill consumption, while retaining fuel consumption", async () => {
    const v = await vehicle();
    await createVehicleEnergyEntry(v.id, CHARGE);
    let energy = await createVehicleEnergyEntry(v.id, { ...CHARGE, occurred_on: "2024-02-01", odometer_km: 1200 });
    expect(energy?.latestConsumptionPer100Km).toBe(10);
    energy = await createVehicleEnergyEntry(v.id, { ...PERIOD, period_start: "2024-03-01" });
    expect(energy?.latestConsumptionPer100Km).toBeNull();
    expect(energy?.entries.every((entry) => entry.consumptionPer100Km == null)).toBe(true);
    const periodId = energy!.entries[0]!.id;
    await createVehicleEnergyEntry(v.id, { ...CHARGE, energy_type: "petrol", unit: "l", occurred_on: "2024-03-01", odometer_km: 1300 });
    energy = await createVehicleEnergyEntry(v.id, { ...CHARGE, energy_type: "petrol", unit: "l", occurred_on: "2024-04-01", odometer_km: 1400 });
    expect(energy?.latestConsumptionPer100Km).toBe(10);
    expect(energy?.entries.filter((entry) => entry.energyType === "electric").every((entry) => entry.consumptionPer100Km == null)).toBe(true);
    await deleteVehicleEnergyEntry(v.id, periodId);
    expect((await getVehicleEnergy(v.id))?.hasPeriodicElectricity).toBe(false);
  });

  it("keeps records scoped to their vehicle and cascades period deletion with the vehicle", async () => {
    const v = await vehicle();
    const other = await vehicle();
    const result = await createVehicleEnergyEntry(v.id, PERIOD);
    const id = result!.entries[0]!.id;
    expect(await updateVehicleEnergyEntry(other.id, id, { total_cost: 200 })).toBeNull();
    expect(await deleteVehicleEnergyEntry(other.id, id)).toBe(false);
    await deleteVehicle(v.id);
    expect((await pool.query("SELECT id FROM vehicle_energy_entries WHERE id = $1", [id])).rows).toEqual([]);
  });

  it("upgrades v8 without changing existing fuel/charging values", async () => {
    const adapter = newDb().adapters.createPg();
    const legacy = new adapter.Pool() as DatabasePool;
    try {
      for (const migration of VEHICLES_MIGRATIONS.slice(0, 8)) await migration.up(legacy);
      await legacy.query("INSERT INTO vehicles (name,vehicle_type,created_at,updated_at) VALUES ('Legacy','car','now','now')");
      await legacy.query(`INSERT INTO vehicle_energy_entries
        (vehicle_id,occurred_on,odometer_meters,energy_type,quantity_milliunits,unit,total_cost_rappen,is_full,created_at,updated_at)
        VALUES (1,'2024-01-31',1100000,'electric',12345,'kwh',550,TRUE,'now','now')`);
      const before = (await legacy.query("SELECT * FROM vehicle_energy_entries")).rows[0];
      await VEHICLES_MIGRATIONS[8].up(legacy);
      expect((await legacy.query("SELECT * FROM vehicle_energy_entries")).rows[0]).toEqual({ ...before, period_start: null, period_end: null });
      await VEHICLES_MIGRATIONS[8].verify?.(legacy, { schemaValidation: false });
    } finally { await legacy.end?.(); }
  });
});
