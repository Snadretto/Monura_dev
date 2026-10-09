
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type DatabasePool } from "@/lib/server/db";
import * as vehicles from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const leasePayload = {
  contract_start: "2024-01-01", contract_end: "2024-12-31", rate: 100,
  payment_interval: "monthly", distance_limit_type: "total", distance_limit_km: 12000,
  start_odometer_km: 1000
};
const fuelPayload = {
  occurred_on: "2024-01-31", odometer_km: 1100,
  energy_type: "petrol", quantity: 10, unit: "l", total_cost: 20
};

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("vehicle acquisition and lease mileage baselines (#44)", () => {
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
  const createVehicleMileageEntry = bind(vehicles.createVehicleMileageEntry);
  const deleteVehicleEnergyEntry = bind(vehicles.deleteVehicleEnergyEntry);
  const deleteVehicleLease = bind(vehicles.deleteVehicleLease);
  const getVehicleCostSummary = bind(vehicles.getVehicleCostSummary);
  const getVehicleLease = bind(vehicles.getVehicleLease);
  const getVehicleMileage = bind(vehicles.getVehicleMileage);
  const getVehicleMileageAnalysis = bind(vehicles.getVehicleMileageAnalysis);
  const updateVehicle = bind(vehicles.updateVehicle);
  const updateVehicleEnergyEntry = bind(vehicles.updateVehicleEnergyEntry);
  const upsertVehicleLease = bind(vehicles.upsertVehicleLease);

  it.each(["owned", "leased"])("uses %s start data without inserting duplicate mileage entries", async (ownershipType) => {
    const vehicle = await createVehicle({
      name: "Baseline fixture", vehicle_type: "car", energy_type: "petrol",
      ownership_type: ownershipType,
      // A lease's own date/odometer pair takes precedence over acquisition metadata.
      acquisition_date: ownershipType === "owned" ? "2024-01-01" : "2020-01-01",
      acquisition_odometer_km: ownershipType === "owned" ? 1000 : 500
    });
    if (ownershipType === "leased") await upsertVehicleLease(vehicle.id, leasePayload);
    const initial = {
      source: ownershipType === "owned" ? "acquisition" : "lease",
      occurredOn: "2024-01-01", odometerKm: 1000
    };
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({
      initialOdometer: initial, ownershipStartOn: "2024-01-01",
      currentOdometerKm: 1000, trackedDistanceKm: 0, entries: []
    });
    const energy = await createVehicleEnergyEntry(vehicle.id, fuelPayload);
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({
      initialOdometer: initial, currentOdometerKm: 1100, trackedDistanceKm: 100,
      entries: [expect.objectContaining({ source: "energy", deltaKm: 100 })]
    });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ trackedDistanceKm: 100 });
    if (ownershipType === "leased") {
      expect(await getVehicleLease(vehicle.id, "2024-01-31")).toMatchObject({ distanceDrivenKm: 100 });
    }
    const expectedPeriod = {
      from: "2024-01-01", to: "2024-01-31", distanceKm: 100,
      calendarDays: 31, entryCount: 1, emptyReason: null,
      averageKmPerDay: 100 / 31, averageKmPerMonth: (100 / 31) * 30.4375
    };
    expect(await getVehicleMileageAnalysis(vehicle.id)).toMatchObject(expectedPeriod);
    expect(await getVehicleMileageAnalysis(vehicle.id, "2020-01-01", "2024-01-31")).toMatchObject(expectedPeriod);
    expect((await pool.query("SELECT * FROM vehicle_mileage_entries WHERE vehicle_id = $1", [vehicle.id])).rows).toEqual([]);

    await expect(createVehicleEnergyEntry(vehicle.id, { ...fuelPayload, occurred_on: "2023-12-31" }))
      .rejects.toThrow("before the initial odometer");
    await expect(createVehicleEnergyEntry(vehicle.id, { ...fuelPayload, odometer_km: 999 }))
      .rejects.toThrow("below the initial reading");
    await expect(updateVehicleEnergyEntry(vehicle.id, energy!.entries[0]!.id, { occurred_on: "2023-12-31" }))
      .rejects.toThrow("before the initial odometer");
    await updateVehicleEnergyEntry(vehicle.id, energy!.entries[0]!.id, { odometer_km: 1200 });
    expect((await getVehicleMileage(vehicle.id))?.trackedDistanceKm).toBe(200);
    await deleteVehicleEnergyEntry(vehicle.id, energy!.entries[0]!.id);
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({ currentOdometerKm: 1000, trackedDistanceKm: 0, entries: [] });
  });

  it.each([
    { acquisition_date: "2024-01-01", acquisition_odometer_km: null },
    { acquisition_date: null, acquisition_odometer_km: 1000 },
    { acquisition_date: null, acquisition_odometer_km: null }
  ])("keeps incomplete acquisition data manual: %j", async (metadata) => {
    const vehicle = await createVehicle({ name: "Incomplete fixture", vehicle_type: "car", energy_type: "petrol", ...metadata });
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({
      currentOdometerKm: null, entries: [],
      initialOdometer: { source: "acquisition", occurredOn: metadata.acquisition_date, odometerKm: metadata.acquisition_odometer_km }
    });
    await expect(createVehicleEnergyEntry(vehicle.id, fuelPayload)).rejects.toThrow("one-time initial odometer");
    await createVehicleMileageEntry(vehicle.id, { occurred_on: "2024-01-01", entry_type: "odometer", odometer_km: 1000 });
    await createVehicleEnergyEntry(vehicle.id, fuelPayload);
    expect((await getVehicleMileage(vehicle.id))?.trackedDistanceKm).toBe(100);
  });

  it("recognizes an explicitly supplied zero as a valid odometer", async () => {
    const vehicle = await createVehicle({
      name: "New car fixture", vehicle_type: "car", energy_type: "petrol",
      acquisition_date: "2024-01-01", acquisition_odometer_km: 0
    });
    await createVehicleEnergyEntry(vehicle.id, { ...fuelPayload, odometer_km: 100 });
    expect((await getVehicleMileage(vehicle.id))?.trackedDistanceKm).toBe(100);
  });

  it("preserves existing manual histories when lease data becomes available", async () => {
    const vehicle = await createVehicle({ name: "Legacy fixture", vehicle_type: "car", energy_type: "petrol", ownership_type: "leased" });
    await createVehicleMileageEntry(vehicle.id, { occurred_on: "2024-01-02", entry_type: "odometer", odometer_km: 1050 });
    await createVehicleEnergyEntry(vehicle.id, fuelPayload);
    const before = await getVehicleMileage(vehicle.id);
    await upsertVehicleLease(vehicle.id, leasePayload);
    const after = await getVehicleMileage(vehicle.id);
    expect(after?.entries).toEqual(before?.entries);
    expect(after?.trackedDistanceKm).toBe(50);
    expect(after?.initialOdometer).toEqual({ source: "manual", occurredOn: "2024-01-02", odometerKm: 1050 });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ trackedDistanceKm: 50 });
    await deleteVehicleLease(vehicle.id);
    expect(await getVehicleMileage(vehicle.id)).toEqual(before);
  });

  it("falls back to acquisition data for a leased vehicle without a contract", async () => {
    const vehicle = await createVehicle({
      name: "Lease without contract fixture", vehicle_type: "car", energy_type: "petrol", ownership_type: "leased",
      acquisition_date: "2024-01-01", acquisition_odometer_km: 1000
    });
    await createVehicleEnergyEntry(vehicle.id, fuelPayload);
    expect((await getVehicleMileage(vehicle.id))?.initialOdometer.source).toBe("acquisition");
  });

  it("handles pre-ownership, inclusive boundary, and explicitly invalid periods", async () => {
    const vehicle = await createVehicle({
      name: "Period fixture", vehicle_type: "car", energy_type: "petrol",
      acquisition_date: "2024-01-01", acquisition_odometer_km: 1000
    });
    await createVehicleEnergyEntry(vehicle.id, fuelPayload);
    for (const from of [undefined, "2020-01-01"]) {
      expect(await getVehicleMileageAnalysis(vehicle.id, from, "2023-12-31")).toMatchObject({
        from: null, to: null, ownershipStartOn: "2024-01-01", emptyReason: "before_ownership",
        distanceKm: 0, calendarDays: 0, entryCount: 0, recordedDays: 0,
        averageKmPerDay: null, averageKmPerMonth: null, daily: []
      });
    }
    expect(await getVehicleMileageAnalysis(vehicle.id, "2020-01-01", "2024-01-01"))
      .toMatchObject({ from: "2024-01-01", to: "2024-01-01", calendarDays: 1, distanceKm: 0 });
    expect(await getVehicleMileageAnalysis(vehicle.id, "2024-01-31", "2024-01-31"))
      .toMatchObject({ calendarDays: 1, distanceKm: 100, averageKmPerDay: 100 });
    await expect(getVehicleMileageAnalysis(vehicle.id, "2023-12-31", "2023-12-30"))
      .rejects.toThrow("from must not be after to");
    await expect(getVehicleMileageAnalysis(vehicle.id, "2024-02-30"))
      .rejects.toThrow("valid date");
  });

  it("excludes pre-ownership distance entries without changing their stored history", async () => {
    const vehicle = await createVehicle({ name: "Bike fixture", vehicle_type: "bicycle", energy_type: "human" });
    await createVehicleMileageEntry(vehicle.id, { occurred_on: "2023-12-31", entry_type: "distance", distance_km: 50 });
    await createVehicleMileageEntry(vehicle.id, { occurred_on: "2024-01-31", entry_type: "distance", distance_km: 100 });
    const before = await getVehicleMileage(vehicle.id);
    await updateVehicle(vehicle.id, { acquisition_date: "2024-01-01" });
    expect((await getVehicleMileage(vehicle.id))?.entries).toEqual(before?.entries);
    expect(await getVehicleMileageAnalysis(vehicle.id, "2020-01-01", "2024-01-31"))
      .toMatchObject({ from: "2024-01-01", calendarDays: 31, distanceKm: 100, entryCount: 1 });
  });
});
