
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ValidationError } from "@/lib/server/errors";
import * as vehicles from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";


(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("vehicles service", () => {
  let fixture: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { fixture = await postgresPantryPlanningFixture(["vehicles"]); });
  beforeEach(async () => { await fixture.reset(); });
  afterAll(async () => { await fixture?.close();  });
  function bind<Args extends unknown[], Result>(service: (context: HouseholdContext, ...args: Args) => Promise<Result>) {
    return (...args: Args) => fixture.run(fixture.a, "vehicles", context => service(context, ...args));
  }
  const createVehicleEnergyEntry = bind(vehicles.createVehicleEnergyEntry);
  const createVehicleEvent = bind(vehicles.createVehicleEvent);
  const createVehicleMileageEntry = bind(vehicles.createVehicleMileageEntry);
  const createVehicleTireSet = bind(vehicles.createVehicleTireSet);
  const createVehicle = bind(vehicles.createVehicle);
  const deleteVehicleEnergyEntry = bind(vehicles.deleteVehicleEnergyEntry);
  const deleteVehicleEvent = bind(vehicles.deleteVehicleEvent);
  const deleteVehicleMileageEntry = bind(vehicles.deleteVehicleMileageEntry);
  const deleteVehicle = bind(vehicles.deleteVehicle);
  const fetchVehicles = bind(vehicles.fetchVehicles);
  const getVehicleEnergy = bind(vehicles.getVehicleEnergy);
  const getVehicleCostSummary = bind(vehicles.getVehicleCostSummary);
  const getVehicleEvents = bind(vehicles.getVehicleEvents);
  const getVehicleFleetSummary = bind(vehicles.getVehicleFleetSummary);
  const getVehicleMileage = bind(vehicles.getVehicleMileage);
  const getVehicleMileageAnalysis = bind(vehicles.getVehicleMileageAnalysis);
  const getVehicleTires = bind(vehicles.getVehicleTires);
  const getVehicleTechnicalProfile = bind(vehicles.getVehicleTechnicalProfile);
  const mountVehicleTireSet = bind(vehicles.mountVehicleTireSet);
  const removeVehicleTireSet = bind(vehicles.removeVehicleTireSet);
  const getVehicle = bind(vehicles.getVehicle);
  const updateVehicleEnergyEntry = bind(vehicles.updateVehicleEnergyEntry);
  const updateVehicleEvent = bind(vehicles.updateVehicleEvent);
  const updateVehicleMileageEntry = bind(vehicles.updateVehicleMileageEntry);
  const updateVehicle = bind(vehicles.updateVehicle);
  const updateVehicleTechnicalProfile = bind(vehicles.updateVehicleTechnicalProfile);

  it("creates, lists, and maps a complete private vehicle record", async () => {
    const vehicle = await createVehicle({
      name: "Family car",
      vehicle_type: "car",
      manufacturer: "Volvo",
      model: "V60",
      variant: "T6",
      model_year: 2024,
      vin: "YV1TEST123",
      registration_number: "ZH 123456",
      ownership_type: "leased",
      acquisition_date: "2026-07-01",
      acquisition_odometer_km: 1250,
      acquisition_cost: "45250.50",
      energy_type: "plug_in_hybrid",
      notes: "Primary household vehicle"
    });

    expect(vehicle).toMatchObject({
      name: "Family car",
      vehicleType: "car",
      manufacturer: "Volvo",
      ownershipType: "leased",
      acquisitionOdometerKm: 1250,
      acquisitionCostRappen: 4_525_050,
      energyType: "plug_in_hybrid"
    });
    expect(await fetchVehicles()).toEqual([vehicle]);
  });

  it("updates and deletes a vehicle without accepting storage-shaped money fields", async () => {
    const created = await createVehicle({ name: "Cargo bike", vehicle_type: "bicycle" });
    const updated = await updateVehicle(created.id, {
      energy_type: "human",
      acquisition_cost: 3899,
      registration_number: "FRAME-42"
    });

    expect(updated).toMatchObject({
      id: created.id,
      energyType: "human",
      acquisitionCostRappen: 389_900,
      registrationNumber: "FRAME-42"
    });
    await expect(
      updateVehicle(created.id, { acquisition_cost_rappen: 1 })
    ).rejects.toBeInstanceOf(ValidationError);

    expect(await deleteVehicle(created.id)).toBe(true);
    expect(await getVehicle(created.id)).toBeNull();
    expect(await deleteVehicle(created.id)).toBe(false);
  });

  it("rejects invalid enums, dates, precision, and empty updates", async () => {
    await expect(
      createVehicle({ name: "Invalid", vehicle_type: "boat" })
    ).rejects.toThrow("vehicle_type must be one of");
    await expect(
      createVehicle({
        name: "Invalid date",
        vehicle_type: "trailer",
        acquisition_date: "2026-02-31"
      })
    ).rejects.toThrow("acquisition_date must be a valid date");
    await expect(
      createVehicle({ name: "Invalid cost", vehicle_type: "caravan", acquisition_cost: 1.999 })
    ).rejects.toThrow("at most two decimals");

    const valid = await createVehicle({ name: "Valid", vehicle_type: "motorcycle" });
    await expect(updateVehicle(valid.id, {})).rejects.toThrow(
      "Provide at least one field to update"
    );
  });

  it("tracks chronological odometer readings from the acquisition baseline", async () => {
    const vehicle = await createVehicle({
      name: "Mileage car",
      vehicle_type: "car",
      acquisition_odometer_km: 1000
    });

    await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-01",
      entry_type: "odometer",
      odometer_km: 1100,
      notes: "First reading"
    });
    const mileage = await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-15",
      entry_type: "odometer",
      odometer_km: 1250.125,
      notes: "Road trip"
    });

    expect(mileage).toMatchObject({
      mode: "odometer",
      currentOdometerKm: 1250.125,
      trackedDistanceKm: 250.125,
      latestEntryOn: "2026-07-15"
    });
    expect(mileage?.entries.map((entry) => entry.deltaKm)).toEqual([150.125, 100]);

    await expect(
      createVehicleMileageEntry(vehicle.id, {
        occurred_on: "2026-07-20",
        entry_type: "odometer",
        odometer_km: 1200
      })
    ).rejects.toThrow("must not decrease");
    await expect(
      createVehicleMileageEntry(vehicle.id, {
        occurred_on: "2026-07-20",
        entry_type: "distance",
        distance_km: 10
      })
    ).rejects.toThrow("cannot mix");
  });

  it("supports distance-only histories and recalculates after updates and deletes", async () => {
    const vehicle = await createVehicle({ name: "Touring bike", vehicle_type: "bicycle" });
    let mileage = await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-10",
      entry_type: "distance",
      distance_km: 12.345
    });
    mileage = await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-11",
      entry_type: "distance",
      distance_km: 5.5
    });
    const latestId = mileage!.entries[0]!.id;

    mileage = await updateVehicleMileageEntry(vehicle.id, latestId, { distance_km: 7.655 });
    expect(mileage?.trackedDistanceKm).toBe(20);
    expect(await deleteVehicleMileageEntry(vehicle.id, latestId)).toBe(true);
    expect((await getVehicleMileage(vehicle.id))?.trackedDistanceKm).toBe(12.345);
  });

  it("calculates full-fill consumption and dynamic energy costs", async () => {
    const vehicle = await createVehicle({
      name: "Fuel car",
      vehicle_type: "car",
      acquisition_odometer_km: 1000,
      energy_type: "petrol"
    });
    await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-06-30",
      entry_type: "odometer",
      odometer_km: 1000
    });
    await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-01",
      odometer_km: 1100,
      energy_type: "petrol",
      quantity: 40,
      unit: "l",
      total_cost: 72,
      is_full: true
    });
    let energy = await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-15",
      odometer_km: 1600,
      energy_type: "petrol",
      quantity: 50,
      unit: "l",
      total_cost: 95.5,
      is_full: true
    });

    expect(energy).toMatchObject({
      totalCostRappen: 16_750,
      latestConsumptionPer100Km: 10
    });
    expect(energy?.entries[0]).toMatchObject({
      quantity: 50,
      unitPriceRappen: 191,
      consumptionPer100Km: 10
    });
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({
      currentOdometerKm: 1600,
      trackedDistanceKm: 600,
      entries: [
        expect.objectContaining({ source: "energy", odometerKm: 1600, deltaKm: 500 }),
        expect.objectContaining({ source: "energy", odometerKm: 1100, deltaKm: 100 }),
        expect.objectContaining({ source: "manual", odometerKm: 1000, deltaKm: 0 })
      ]
    });
    expect(await getVehicleMileageAnalysis(vehicle.id)).toMatchObject({
      from: "2026-06-30",
      to: "2026-07-15",
      distanceKm: 600,
      entryCount: 3,
      recordedDays: 3,
      calendarDays: 16,
      averageKmPerDay: 37.5,
      averageKmPerMonth: 1141.40625,
      daily: [
        { date: "2026-06-30", distanceKm: 0 },
        { date: "2026-07-01", distanceKm: 100 },
        { date: "2026-07-15", distanceKm: 500 }
      ]
    });
    expect(await getVehicleMileageAnalysis(vehicle.id, "2026-07-01", "2026-07-15")).toMatchObject({
      distanceKm: 600,
      entryCount: 2,
      calendarDays: 15,
      averageKmPerDay: 40
    });
    await expect(getVehicleMileageAnalysis(vehicle.id, "2026-07-15", "2026-07-01"))
      .rejects.toThrow("from must not be after to");
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({
      energyCostRappen: 16_750,
      totalCostRappen: 16_750,
      trackedDistanceKm: 600,
      costPerKmRappen: 28
    });

    const latestId = energy!.entries[0]!.id;
    energy = await updateVehicleEnergyEntry(vehicle.id, latestId, { total_cost: 100 });
    expect(energy?.totalCostRappen).toBe(17_200);
    expect(await deleteVehicleEnergyEntry(vehicle.id, latestId)).toBe(true);
    expect((await getVehicleEnergy(vehicle.id))?.totalCostRappen).toBe(7200);
  });

  it("rejects incompatible energy units and decreasing energy odometers", async () => {
    const vehicle = await createVehicle({
      name: "EV",
      vehicle_type: "car",
      acquisition_odometer_km: 100,
      energy_type: "electric"
    });
    await expect(
      createVehicleEnergyEntry(vehicle.id, {
        occurred_on: "2026-07-01",
        energy_type: "electric",
        quantity: 20,
        unit: "l",
        total_cost: 8
      })
    ).rejects.toThrow("electric entries must use kwh");

    await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-06-30",
      entry_type: "odometer",
      odometer_km: 100
    });

    await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-01",
      odometer_km: 200,
      energy_type: "electric",
      quantity: 20,
      unit: "kwh",
      total_cost: 8,
      is_full: false
    });
    await expect(
      createVehicleEnergyEntry(vehicle.id, {
        occurred_on: "2026-07-02",
        odometer_km: 150,
        energy_type: "electric",
        quantity: 10,
        unit: "kwh",
        total_cost: 4,
        is_full: false
      })
    ).rejects.toThrow("must not decrease");
  });

  it("accepts one initial motor-vehicle odometer and requires later progress through energy entries", async () => {
    const vehicle = await createVehicle({
      name: "Single baseline car",
      vehicle_type: "car",
      energy_type: "petrol",
      acquisition_odometer_km: 65_000
    });

    await expect(createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-02",
      odometer_km: 70_100,
      energy_type: "petrol",
      quantity: 20,
      unit: "l",
      total_cost: 35,
      is_full: false
    })).rejects.toThrow("initial odometer");

    await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-01",
      entry_type: "odometer",
      odometer_km: 70_000
    });
    await expect(createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-02",
      entry_type: "odometer",
      odometer_km: 70_100
    })).rejects.toThrow("only be recorded once");

    await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-02",
      odometer_km: 70_100,
      energy_type: "petrol",
      quantity: 20,
      unit: "l",
      total_cost: 35,
      is_full: false
    });
    expect(await getVehicleMileage(vehicle.id)).toMatchObject({
      currentOdometerKm: 70_100,
      trackedDistanceKm: 5_100
    });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({
      energyCostRappen: 3_500,
      trackedDistanceKm: 100,
      costPerKmRappen: 35
    });
  });

  it("tracks service, repair, cleaning, and modification events with cost items", async () => {
    const vehicle = await createVehicle({ name: "Workshop car", vehicle_type: "car", energy_type: "petrol" });
    let events = await createVehicleEvent(vehicle.id, {
      event_type: "service", occurred_on: "2026-07-10", odometer_km: 50_000,
      provider: "Garage", description: "Annual service",
      items: [{ description: "Labour", cost: 180 }, { description: "Oil", cost: 75.5 }]
    });
    expect(events).toMatchObject({ totalCostRappen: 25_550, entries: [expect.objectContaining({ eventType: "service", totalCostRappen: 25_550 })] });
    const id = events!.entries[0]!.id;
    events = await updateVehicleEvent(vehicle.id, id, {
      event_type: "modification", occurred_on: "2026-07-11", odometer_km: 50_050,
      provider: "Custom shop", description: "Roof rack", modification_status: "active",
      items: [{ description: "Rack", cost: 450 }]
    });
    expect(events?.entries[0]).toMatchObject({ eventType: "modification", modificationStatus: "active", totalCostRappen: 45_000 });
    expect(await deleteVehicleEvent(vehicle.id, id)).toBe(true);
    expect((await getVehicleEvents(vehicle.id))?.entries).toHaveLength(0);

    events = await createVehicleEvent(vehicle.id, {
      event_type: "insurance", occurred_on: "2026-07-12", provider: "Test Insurance",
      description: "Annual comprehensive cover",
      items: [{ description: "Annual insurance premium", cost: 1240.8 }]
    });
    expect(events).toMatchObject({
      totalCostRappen: 124_080,
      entries: [expect.objectContaining({ eventType: "insurance", provider: "Test Insurance", totalCostRappen: 124_080 })]
    });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({
      acquisitionCostRappen: 0,
      energyCostRappen: 0,
      eventCostRappen: 124_080,
      totalCostRappen: 124_080,
      trackedDistanceKm: 0,
      costPerKmRappen: null
    });
  });

  it("aggregates fleet costs, distance, cost per kilometre, and due notices", async () => {
    const car = await createVehicle({
      name: "Fleet car", vehicle_type: "car", energy_type: "petrol", acquisition_cost: 1000
    });
    const bicycle = await createVehicle({
      name: "Fleet bicycle", vehicle_type: "bicycle", energy_type: "human", acquisition_cost: 500
    });
    await createVehicleMileageEntry(car.id, {
      occurred_on: "2026-07-01", entry_type: "odometer", odometer_km: 100
    });
    await createVehicleEnergyEntry(car.id, {
      occurred_on: "2026-07-10", odometer_km: 200, energy_type: "petrol",
      quantity: 20, unit: "l", total_cost: 50
    });
    await createVehicleMileageEntry(bicycle.id, {
      occurred_on: "2026-07-05", entry_type: "distance", distance_km: 50
    });
    await createVehicleEvent(car.id, {
      event_type: "service", occurred_on: "2026-07-10", provider: "Garage",
      description: "Service with elapsed schedule", next_due_on: "2026-07-11", items: []
    });
    await createVehicleTireSet(car.id, {
      name: "Old tires", tire_type: "summer", manufactured_on: "2010-01-01",
      purchase_cost: 0, manufacturer: "", model: "", dimension: "", storage_location: ""
    });

    const fleet = await getVehicleFleetSummary();
    expect(fleet).toMatchObject({
      vehicleCount: 2,
      totalCostRappen: 155_000,
      totalTrackedDistanceKm: 150,
      costPerKmRappen: 1033,
      serviceDueCount: 1,
      tireWarningCount: 1,
      vignetteReminderCount: 0,
      leaseWarningCount: 0,
      attentionCount: 2
    });
    expect(fleet.entries).toEqual([
      expect.objectContaining({ vehicleId: bicycle.id, totalCostRappen: 50_000, trackedDistanceKm: 50, costPerKmRappen: 1000, attentionCount: 0 }),
      expect.objectContaining({ vehicleId: car.id, totalCostRappen: 105_000, trackedDistanceKm: 100, costPerKmRappen: 1050, serviceDue: true, tireWarningCount: 1, attentionCount: 2 })
    ]);
  });

  it("tracks tire mounting intervals, warnings, and tire costs", async () => {
    const vehicle = await createVehicle({ name: "Tire car", vehicle_type: "car", energy_type: "petrol" });
    let tires = await createVehicleTireSet(vehicle.id, {
      name: "Winter set", tire_type: "winter", manufacturer: "Test", model: "Snow",
      dimension: "225/45 R18", manufactured_on: "2018-01-01", expected_distance_km: 100,
      purchase_cost: 1000, storage_location: "Garage"
    });
    const setId = tires!.sets[0]!.id;
    tires = await mountVehicleTireSet(vehicle.id, setId, { mounted_on: "2026-07-01", odometer_km: 70_000 });
    expect(tires?.sets[0]).toMatchObject({ isMounted: true, ageWarning: true });
    tires = await removeVehicleTireSet(vehicle.id, setId, { removed_on: "2026-07-20", odometer_km: 70_120 });
    expect(tires?.sets[0]).toMatchObject({ isMounted: false, mountedDistanceKm: 120, distanceWarning: true });
    expect((await getVehicleTires(vehicle.id))?.totalCostRappen).toBe(100_000);
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ tireCostRappen: 100_000, totalCostRappen: 100_000 });
  });

  it("stores typed and custom technical vehicle data without rounding", async () => {
    const vehicle = await createVehicle({ name: "Technical car", vehicle_type: "car" });
    expect(await getVehicleTechnicalProfile(vehicle.id)).toMatchObject({ vehicleId: vehicle.id, powerKw: null, attributes: [] });

    const technical = await updateVehicleTechnicalProfile(vehicle.id, {
      type_approval_number: "1AB234", power_kw: "152.375", displacement_cc: 1969,
      curb_weight_kg: "1844.5", gross_weight_kg: 2400, payload_kg: "555.5",
      towing_capacity_kg: 2000, seats: 5, notes: "Swiss type certificate",
      attributes: [{ name: "CO2 emissions", value: "42", unit: "g/km" }, { name: "Wheelbase", value: "2872", unit: "mm" }]
    });
    expect(technical).toMatchObject({
      typeApprovalNumber: "1AB234", powerKw: 152.375, displacementCc: 1969,
      curbWeightKg: 1844.5, payloadKg: 555.5, seats: 5,
      attributes: [expect.objectContaining({ name: "CO2 emissions", value: "42", unit: "g/km" }), expect.objectContaining({ name: "Wheelbase" })]
    });
    await expect(updateVehicleTechnicalProfile(vehicle.id, {
      attributes: [{ name: "Color", value: "Black" }, { name: "color", value: "Blue" }]
    })).rejects.toThrow("attribute names must be unique");
  });
});
