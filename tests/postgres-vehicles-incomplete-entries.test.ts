import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting } from "@/lib/server/db";
import * as v from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const vehiclePayload = { name: "Incomplete history", vehicle_type: "car", energy_type: "petrol",
  acquisition_date: "2024-01-01", acquisition_odometer_km: 1000 };
const fuel = { occurred_on: "2024-01-02", odometer_km: 1100, energy_type: "petrol", unit: "l", is_full: true };
const reading = { occurred_on: "2024-01-03", entry_type: "odometer", odometer_km: 1200 };

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("independent mileage and unknown energy values (#47)", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["vehicles"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  function run<T>(action: (c: HouseholdContext) => Promise<T>, household?: string) {
    return f.run(household ?? f.a, "vehicles", action);
  }

  it.each([undefined, null, "", "  "])("persists missing values as null (%j), separately from known zero", async (unknown) => {
    const car = await run(c => v.createVehicle(c, vehiclePayload));
    const summary = await run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, quantity: unknown, total_cost: unknown }));
    const entry = summary!.entries[0]!;
    expect(entry).toMatchObject({ quantity: null, totalCostRappen: null, unitPriceRappen: null, consumptionPer100Km: null });
    expect(summary).toMatchObject({ unknownCostCount: 1, totalCostRappen: 0 });
    expect((await f.pool.query("SELECT quantity_milliunits,total_cost_rappen FROM vehicle_energy_entries WHERE id=$1", [entry.id])).rows)
      .toEqual([{ quantity_milliunits: null, total_cost_rappen: null }]);
    expect(await run(c => v.getVehicleMileage(c, car.id))).toMatchObject({ trackedDistanceKm: 100 });
    expect(await run(c => v.getVehicleCostSummary(c, car.id))).toMatchObject({ unknownEnergyCostCount: 1, costPerKmRappen: null });
    const free = await run(c => v.updateVehicleEnergyEntry(c, car.id, entry.id, { quantity: "10.125", total_cost: "0" }));
    expect(free).toMatchObject({ unknownCostCount: 0, entries: [expect.objectContaining({ quantity: 10.125, totalCostRappen: 0, unitPriceRappen: 0 })] });
    expect(await run(c => v.getVehicleCostSummary(c, car.id))).toMatchObject({ unknownEnergyCostCount: 0, costPerKmRappen: 0 });
    const cleared = await run(c => v.updateVehicleEnergyEntry(c, car.id, entry.id, { quantity: null, total_cost: "" }));
    expect(cleared!.entries[0]).toMatchObject({ quantity: null, totalCostRappen: null, unitPriceRappen: null });
    // A partial update must leave unknown amounts unknown.
    expect((await run(c => v.updateVehicleEnergyEntry(c, car.id, entry.id, { notes: "Still awaiting receipt" })))!.entries[0])
      .toMatchObject({ quantity: null, totalCostRappen: null });
  });

  it("counts known costs once, marks incomplete vehicle/fleet totals, and recovers after correction/deletion", async () => {
    const car = await run(c => v.createVehicle(c, vehiclePayload));
    await run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, total_cost: 20 }));
    const missing = await run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, occurred_on: "2024-01-03", odometer_km: 1200, quantity: 10 }));
    const id = missing!.entries[0]!.id;
    expect(await run(c => v.getVehicleCostSummary(c, car.id)))
      .toMatchObject({ totalCostRappen: 2000, energyCostRappen: 2000, unknownEnergyCostCount: 1, trackedDistanceKm: 200, costPerKmRappen: null });
    expect(await run(c => v.getVehicleFleetSummary(c)))
      .toMatchObject({ totalCostRappen: 2000, unknownEnergyCostCount: 1, costPerKmRappen: null });
    await run(c => v.updateVehicleEnergyEntry(c, car.id, id, { total_cost: 10 }));
    expect(await run(c => v.getVehicleFleetSummary(c)))
      .toMatchObject({ totalCostRappen: 3000, unknownEnergyCostCount: 0, costPerKmRappen: 15 });
    await run(c => v.updateVehicleEnergyEntry(c, car.id, id, { total_cost: null }));
    await run(c => v.deleteVehicleEnergyEntry(c, car.id, id));
    expect(await run(c => v.getVehicleFleetSummary(c)))
      .toMatchObject({ totalCostRappen: 2000, unknownEnergyCostCount: 0, costPerKmRappen: 20 });
  });

  it("allows repeatable manual progress with an automatic baseline and never doubles energy mileage", async () => {
    const car = await run(c => v.createVehicle(c, vehiclePayload));
    let mileage = await run(c => v.createVehicleMileageEntry(c, car.id, reading));
    const id = mileage!.entries[0]!.id;
    expect(mileage).toMatchObject({ initialOdometer: { source: "acquisition", odometerKm: 1000 }, trackedDistanceKm: 200,
      entries: [expect.objectContaining({ source: "manual", isInitial: false })] });
    expect((await run(c => v.getVehicleEnergy(c, car.id)))!.entries).toEqual([]);
    await run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, quantity: 10, total_cost: 20 }));
    // Same-day readings are ordered by their odometer, even if entered later.
    mileage = await run(c => v.createVehicleMileageEntry(c, car.id, { ...reading, odometer_km: 1250 }));
    expect(mileage).toMatchObject({ trackedDistanceKm: 250, currentOdometerKm: 1250 });
    expect(mileage!.entries.reduce((sum, entry) => sum + entry.deltaKm, 0)).toBe(250);
    expect(await run(c => v.getVehicleMileageAnalysis(c, car.id))).toMatchObject({ distanceKm: 250 });
    expect(await run(c => v.getVehicleCostSummary(c, car.id))).toMatchObject({ trackedDistanceKm: 250, costPerKmRappen: 8 });
    const before = await run(c => v.getVehicleMileage(c, car.id));
    await expect(run(c => v.updateVehicleMileageEntry(c, car.id, id, { odometer_km: 1050 }))).rejects.toThrow("must not decrease");
    await expect(run(c => v.updateVehicleEnergyEntry(c, car.id, before!.entries.find(e => e.source === "energy")!.id, { odometer_km: 1300 })))
      .rejects.toThrow("must not decrease");
    await expect(run(c => v.createVehicleMileageEntry(c, car.id, { ...reading, occurred_on: "2023-12-31" })))
      .rejects.toThrow("initial odometer");
    expect(await run(c => v.getVehicleMileage(c, car.id))).toEqual(before);
    expect(await run(c => v.deleteVehicleMileageEntry(c, car.id, id))).toBe(true);
    expect((await run(c => v.getVehicleMileage(c, car.id)))!.trackedDistanceKm).toBe(250);
  });

  it("protects an explicit initial reading while allowing later manual readings to be corrected/deleted", async () => {
    const car = await run(c => v.createVehicle(c, { name: "Manual start", vehicle_type: "car", energy_type: "petrol" }));
    const first = await run(c => v.createVehicleMileageEntry(c, car.id, { ...reading, occurred_on: "2024-01-01", odometer_km: 1000 }));
    const initialId = first!.entries[0]!.id;
    const later = await run(c => v.createVehicleMileageEntry(c, car.id, reading));
    const laterId = later!.entries[0]!.id;
    await expect(run(c => v.deleteVehicleMileageEntry(c, car.id, initialId))).rejects.toThrow("baseline");
    await run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, quantity: 10, total_cost: 20 }));
    await expect(run(c => v.updateVehicleMileageEntry(c, car.id, initialId, { occurred_on: "2024-01-04" })))
      .rejects.toThrow("initial odometer");
    await run(c => v.updateVehicleMileageEntry(c, car.id, laterId, { odometer_km: 1250 }));
    expect(await run(c => v.deleteVehicleMileageEntry(c, car.id, laterId))).toBe(true);
    expect(await run(c => v.getVehicleMileage(c, car.id)))
      .toMatchObject({ trackedDistanceKm: 100, initialOdometer: { source: "manual", odometerKm: 1000 } });
  });

  it("does not bridge unknown amounts and resumes consumption after a fresh full boundary", async () => {
    const car = await run(c => v.createVehicle(c, vehiclePayload));
    async function add(day: number, km: number, quantity: number | null, full = true) {
      return run(c => v.createVehicleEnergyEntry(c, car.id, { ...fuel, occurred_on: `2024-01-${String(day).padStart(2, "0")}`, odometer_km: km, quantity, is_full: full, total_cost: 0 }));
    }
    await add(2, 1100, 10);
    expect((await add(3, 1200, 10))!.latestConsumptionPer100Km).toBe(10);
    expect((await add(4, 1250, null, false))!.latestConsumptionPer100Km).toBeNull();
    expect((await add(5, 1300, 10))!.entries[0]!.consumptionPer100Km).toBeNull();
    expect((await add(6, 1400, 10))!.latestConsumptionPer100Km).toBe(10);
    expect((await add(7, 1500, null))!.latestConsumptionPer100Km).toBeNull();
    expect((await add(8, 1600, 10))!.latestConsumptionPer100Km).toBe(10);
    await add(9, 1650, 5, false);
    expect((await add(10, 1700, 5))!.latestConsumptionPer100Km).toBe(10);
  });

  it("accepts unknown electricity periods without creating mileage or bypassing overlap rules", async () => {
    const car = await run(c => v.createVehicle(c, { name: "Electric", vehicle_type: "car", energy_type: "electric" }));
    const period = { entry_kind: "periodic", period_start: "2024-01-01", period_end: "2024-01-31" };
    const summary = await run(c => v.createVehicleEnergyEntry(c, car.id, period));
    expect(summary).toMatchObject({ unknownCostCount: 1, entries: [expect.objectContaining({ quantity: null, totalCostRappen: null })] });
    expect((await run(c => v.getVehicleMileage(c, car.id)))!.entries).toEqual([]);
    await expect(run(c => v.createVehicleEnergyEntry(c, car.id, period))).rejects.toThrow("overlaps");
    await run(c => v.updateVehicleEnergyEntry(c, car.id, summary!.entries[0]!.id, { total_cost: 0 }));
    expect((await run(c => v.getVehicleEnergy(c, car.id)))!.unknownCostCount).toBe(0);
  });

  it("keeps incomplete histories and manual progress isolated by household", async () => {
    const car = await run(c => v.createVehicle(c, vehiclePayload));
    const mileage = await run(c => v.createVehicleMileageEntry(c, car.id, reading));
    const energy = await run(c => v.createVehicleEnergyEntry(c, car.id, fuel));
    const energyId = energy!.entries[0]!.id, mileageId = mileage!.entries[0]!.id;
    expect(await run(c => v.getVehicleEnergy(c, car.id), f.b)).toBeNull();
    expect(await run(c => v.createVehicleMileageEntry(c, car.id, reading), f.b)).toBeNull();
    expect(await run(c => v.createVehicleEnergyEntry(c, car.id, fuel), f.b)).toBeNull();
    expect(await run(c => v.updateVehicleEnergyEntry(c, car.id, energyId, { total_cost: 0 }), f.b)).toBeNull();
    expect(await run(c => v.updateVehicleMileageEntry(c, car.id, mileageId, { odometer_km: 1300 }), f.b)).toBeNull();
    expect(await run(c => v.deleteVehicleMileageEntry(c, car.id, mileageId), f.b)).toBe(false);
    expect(await run(c => v.deleteVehicleEnergyEntry(c, car.id, energyId), f.b)).toBe(false);
    expect(await run(c => v.getVehicleFleetSummary(c), f.b)).toMatchObject({ vehicleCount: 0, unknownEnergyCostCount: 0 });
    expect(await run(c => v.getVehicleEnergy(c, car.id))).toEqual(energy);
    expect(await run(c => v.getVehicleMileage(c, car.id))).toMatchObject({ trackedDistanceKm: 200 });
  });

  it("upgrades v10 losslessly, preserves the manual baseline and known zero, and survives restart", async () => {
    // Reconstruct v10 on this disposable schema only; historical migrations and
    // their recorded checksums remain unchanged.
    await f.pool.query("ALTER TABLE vehicle_mileage_entries DROP COLUMN is_initial");
    await f.pool.query("ALTER TABLE vehicle_energy_entries DROP CONSTRAINT vehicle_energy_quantity_valid, DROP CONSTRAINT vehicle_energy_cost_valid, ALTER COLUMN quantity_milliunits SET NOT NULL, ALTER COLUMN total_cost_rappen SET NOT NULL, ALTER COLUMN total_cost_rappen SET DEFAULT 0");
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id='vehicles' AND version=11");
    const now = "2024-01-01T00:00:00Z";
    const car = (await f.pool.query("INSERT INTO vehicles (name,vehicle_type,energy_type,acquisition_date,acquisition_odometer_km,household_id,created_at,updated_at) VALUES ('Legacy','car','petrol','2024-01-01',1000,$1,$2,$2) RETURNING id", [f.a, now])).rows[0];
    await f.pool.query("INSERT INTO vehicle_mileage_entries (vehicle_id,occurred_on,entry_type,odometer_meters,household_id,created_at,updated_at) VALUES ($1,'2024-01-02','odometer',1050000,$2,$3,$3)", [car.id, f.a, now]);
    await f.pool.query("INSERT INTO vehicle_energy_entries (vehicle_id,occurred_on,odometer_meters,energy_type,quantity_milliunits,unit,total_cost_rappen,household_id,created_at,updated_at) VALUES ($1,'2024-01-03',1100000,'petrol',10000,'l',0,$2,$3,$3)", [car.id, f.a, now]);
    const before = (await f.pool.query("SELECT * FROM vehicle_energy_entries")).rows;
    resetModuleDatabaseReadinessForTesting("vehicles");
    await ensureDatabase(["vehicles"]);
    expect((await f.pool.query("SELECT * FROM vehicle_energy_entries")).rows).toEqual(before);
    expect(await run(c => v.getVehicleMileage(c, car.id)))
      .toMatchObject({ initialOdometer: { source: "manual", odometerKm: 1050 }, trackedDistanceKm: 100 });
    expect(await run(c => v.getVehicleCostSummary(c, car.id)))
      .toMatchObject({ trackedDistanceKm: 50, unknownEnergyCostCount: 0, costPerKmRappen: 0 });
    await run(c => v.createVehicleMileageEntry(c, car.id, { ...reading, occurred_on: "2024-01-04" }));
    const after = await run(c => v.getVehicleMileage(c, car.id));
    resetModuleDatabaseReadinessForTesting("vehicles");
    await ensureDatabase(["vehicles"]);
    expect(await run(c => v.getVehicleMileage(c, car.id))).toEqual(after);
    await expect(f.pool.query("UPDATE vehicle_energy_entries SET quantity_milliunits=0")).rejects.toThrow("vehicle_energy_quantity_valid");
    await expect(f.pool.query("UPDATE vehicle_energy_entries SET total_cost_rappen=-1")).rejects.toThrow("vehicle_energy_cost_valid");
  });
});
