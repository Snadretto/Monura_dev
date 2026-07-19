import { newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ensureDatabase,
  type DatabasePool,
  setDatabasePoolForTesting
} from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import {
  createVehicle,
  deleteVehicle,
  fetchVehicles,
  getVehicle,
  updateVehicle
} from "@/lib/server/modules/vehicles/service";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

describe("vehicles service", () => {
  let pool: DatabasePool & { end?: () => Promise<void> };

  beforeEach(async () => {
    process.env.MONURA_ENABLED_MODULES = "vehicles";
    const memoryDb = newDb();
    const adapter = memoryDb.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool & { end?: () => Promise<void> };
    setDatabasePoolForTesting(pool);
    await ensureDatabase();
  });

  afterEach(async () => {
    if (pool.end) await pool.end();
    setDatabasePoolForTesting(null);
    if (originalEnabledModules === undefined) {
      delete process.env.MONURA_ENABLED_MODULES;
    } else {
      process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
    }
  });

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
});
