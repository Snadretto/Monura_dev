import { rm } from "node:fs/promises";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ValidationError } from "@/lib/server/errors";
import { calculateVehicleLease } from "@/lib/server/modules/vehicles/lease-service";
import * as vehicles from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const uploadEnvironment = vi.hoisted(() => { const previous = process.env.MONURA_UPLOAD_ROOT; const root = `/tmp/monura-vehicles-leasing-${process.pid}-${Date.now()}`; process.env.MONURA_UPLOAD_ROOT = root; return { root, previous }; });


const TEST_UPLOAD_ROOT = uploadEnvironment.root;

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("vehicle leasing", () => {
  let fixture: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { fixture = await postgresPantryPlanningFixture(["vehicles"]); });
  beforeEach(async () => { await fixture.reset(); });
  afterAll(async () => { await fixture?.close(); await rm(TEST_UPLOAD_ROOT, { recursive: true, force: true }); if (uploadEnvironment.previous === undefined) delete process.env.MONURA_UPLOAD_ROOT; else process.env.MONURA_UPLOAD_ROOT = uploadEnvironment.previous; });
  function bind<Args extends unknown[], Result>(service: (context: HouseholdContext, ...args: Args) => Promise<Result>) {
    return (...args: Args) => fixture.run(fixture.a, "vehicles", context => service(context, ...args));
  }
  const createVehicle = bind(vehicles.createVehicle);
  const createVehicleDocument = bind(vehicles.createVehicleDocument);
  const createVehicleEnergyEntry = bind(vehicles.createVehicleEnergyEntry);
  const createVehicleMileageEntry = bind(vehicles.createVehicleMileageEntry);
  const deleteVehicleLease = bind(vehicles.deleteVehicleLease);
  const getVehicleCostSummary = bind(vehicles.getVehicleCostSummary);
  const getVehicleLease = bind(vehicles.getVehicleLease);
  const updateVehicle = bind(vehicles.updateVehicle);
  const upsertVehicleLease = bind(vehicles.upsertVehicleLease);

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
