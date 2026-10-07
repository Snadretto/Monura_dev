import { newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDatabase, type DatabasePool, setDatabasePoolForTesting } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { calculateVehicleLease } from "@/lib/server/modules/vehicles/lease-service";
import {
  createVehicle,
  createVehicleDocument,
  createVehicleEnergyEntry,
  createVehicleMileageEntry,
  deleteVehicleLease,
  getVehicleCostSummary,
  getVehicleLease,
  updateVehicle,
  upsertVehicleLease
} from "@/lib/server/modules/vehicles/service";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

describe("vehicle leasing", () => {
  let pool: DatabasePool & { end?: () => Promise<void> };

  beforeEach(async () => {
    process.env.MONURA_ENABLED_MODULES = "vehicles";
    const memoryDb = newDb();
    const adapter = memoryDb.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool & { end?: () => Promise<void> };
    setDatabasePoolForTesting(pool);
    await ensureDatabase(["vehicles"]);
  });

  afterEach(async () => {
    if (pool.end) await pool.end();
    setDatabasePoolForTesting(null);
    if (originalEnabledModules === undefined) delete process.env.MONURA_ENABLED_MODULES;
    else process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  });

  it("calculates allowance, projection, and due payments at a fixed date", () => {
    const result = calculateVehicleLease({
      contractStart: "2026-07-01",
      contractEnd: "2027-06-30",
      rateRappen: 50_000,
      paymentInterval: "monthly",
      distanceLimitType: "total",
      distanceLimitKm: 12_000,
      startOdometerKm: 70_000,
      currentOdometerKm: 71_000
    }, "2026-09-30");

    expect(result).toMatchObject({
      distanceDrivenKm: 1000,
      includedDistanceKm: 12_000,
      remainingDistanceKm: 11_000,
      paymentCount: 3,
      totalPaymentCount: 12,
      accruedCostRappen: 150_000,
      totalContractCostRappen: 600_000,
      warning: false
    });
    expect(result.projectedTotalDistanceKm).toBeGreaterThan(3900);
    expect(result.projectedExcessDistanceKm).toBe(0);
  });

  it("stores one contract, links its protected document, and includes accrued rates in costs", async () => {
    const vehicle = await createVehicle({
      name: "Leased EV", vehicle_type: "car", ownership_type: "leased",
      acquisition_cost: 1000, energy_type: "electric"
    });
    await createVehicleMileageEntry(vehicle.id, {
      occurred_on: "2026-07-01", entry_type: "odometer", odometer_km: 70_000
    });
    await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-15", odometer_km: 70_500, energy_type: "electric",
      quantity: 40, unit: "kwh", total_cost: 12
    });
    const documents = await createVehicleDocument(vehicle.id, {
      document_type: "contract", title: "Lease agreement", notes: ""
    }, new File(["%PDF-1.7\nlease"], "lease.pdf", { type: "application/pdf" }));

    const lease = await upsertVehicleLease(vehicle.id, {
      contract_start: "2026-07-01", contract_end: "2027-06-30", rate: "500.00",
      payment_interval: "monthly", distance_limit_type: "total", distance_limit_km: 12_000,
      start_odometer_km: 70_000, document_id: documents!.documents[0]!.id, notes: "36 month plan"
    }, "2026-07-20");

    expect(lease).toMatchObject({
      documentTitle: "Lease agreement", distanceDrivenKm: 500,
      includedDistanceKm: 12_000, remainingDistanceKm: 11_500,
      accruedCostRappen: 50_000, paymentCount: 1
    });
    expect((await getVehicleLease(vehicle.id, "2026-07-10"))?.distanceDrivenKm).toBe(0);
    expect((await getVehicleLease(vehicle.id, "2026-08-01"))?.accruedCostRappen).toBe(100_000);
    const costs = await getVehicleCostSummary(vehicle.id);
    expect(costs?.leaseCostRappen).toBeGreaterThanOrEqual(50_000);
    expect(costs?.totalCostRappen).toBe(100_000 + 1200 + costs!.leaseCostRappen);

    await expect(updateVehicle(vehicle.id, { ownership_type: "owned" })).rejects.toThrow(
      "Delete the lease contract before changing ownership_type to owned"
    );

    expect(await deleteVehicleLease(vehicle.id)).toBe(true);
    expect((await updateVehicle(vehicle.id, { ownership_type: "owned" }))?.ownershipType).toBe("owned");
    expect(await getVehicleLease(vehicle.id)).toBeNull();
  });

  it("rejects contracts for owned vehicles and cross-vehicle documents", async () => {
    const owned = await createVehicle({ name: "Owned", vehicle_type: "car" });
    const leased = await createVehicle({ name: "Leased", vehicle_type: "car", ownership_type: "leased" });
    const documents = await createVehicleDocument(owned.id, {
      document_type: "contract", title: "Wrong contract", notes: ""
    }, new File(["%PDF-1.7\ncontract"], "contract.pdf", { type: "application/pdf" }));
    const payload = {
      contract_start: "2026-07-01", contract_end: "2027-06-30", rate: 500,
      payment_interval: "monthly", distance_limit_type: "annual", distance_limit_km: 12_000,
      start_odometer_km: 70_000, notes: ""
    };

    await expect(upsertVehicleLease(owned.id, payload)).rejects.toBeInstanceOf(ValidationError);
    await expect(upsertVehicleLease(leased.id, {
      ...payload, document_id: documents!.documents[0]!.id
    })).rejects.toThrow("document_id must reference a document belonging to this vehicle");
  });
});
