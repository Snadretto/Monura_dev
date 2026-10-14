import type { HouseholdContext } from "@/lib/server/households/context";
import { mapVehiclesSequentially, queryVehiclesDatabase, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";

import { getVehicleMileage } from "@/lib/server/modules/vehicles/activity-service";
import { getVehicleLease } from "@/lib/server/modules/vehicles/lease-service";
import { getVehicleEvents } from "@/lib/server/modules/vehicles/event-service";
import { getVehicleTires } from "@/lib/server/modules/vehicles/tire-service";
import { getVehicleDocuments } from "@/lib/server/modules/vehicles/document-service";
import type { VehicleCostSummary, VehicleFleetEntrySummary, VehicleFleetSummary } from "@/lib/types";

function asNumber(value: unknown): number { return typeof value === "number" ? value : Number(value); }

export async function getVehicleCostSummary(context: HouseholdContext, vehicleId: number): Promise<VehicleCostSummary | null> {
  await lockVehiclesHousehold(context);

  const [vehicle, energy, events, tires, vignettes, mileage, lease] = [await queryVehiclesDatabase<{ acquisition_cost_rappen: number }>(context, "SELECT acquisition_cost_rappen FROM vehicles WHERE id=$1", [vehicleId]),
    await queryVehiclesDatabase<{ total: number; unknown_count: number }>(context, "SELECT COALESCE(SUM(total_cost_rappen),0) AS total, COUNT(*) FILTER (WHERE total_cost_rappen IS NULL) AS unknown_count FROM vehicle_energy_entries WHERE vehicle_id=$1", [vehicleId]),
    await queryVehiclesDatabase<{ total: number }>(context, `SELECT COALESCE(SUM(i.cost_rappen),0) AS total FROM vehicle_event_items i JOIN vehicle_events e ON e.id=i.event_id WHERE e.vehicle_id=$1`, [vehicleId]),
    await queryVehiclesDatabase<{ total: number }>(context, "SELECT COALESCE(SUM(purchase_cost_rappen),0) AS total FROM vehicle_tire_sets WHERE vehicle_id=$1", [vehicleId]),
    await queryVehiclesDatabase<{ total: number }>(context, "SELECT COALESCE(SUM(cost_rappen),0) AS total FROM vehicle_vignettes WHERE vehicle_id=$1", [vehicleId]),
    await getVehicleMileage(context, vehicleId),
    await getVehicleLease(context, vehicleId)] as const;
  if (!vehicle.rows[0] || !mileage) return null;
  const acquisitionCostRappen = asNumber(vehicle.rows[0].acquisition_cost_rappen);
  const energyCostRappen = asNumber(energy.rows[0]?.total || 0);
  const unknownEnergyCostCount = asNumber(energy.rows[0]?.unknown_count || 0);
  const eventCostRappen = asNumber(events.rows[0]?.total || 0);
  const tireCostRappen = asNumber(tires.rows[0]?.total || 0);
  const vignetteCostRappen = asNumber(vignettes.rows[0]?.total || 0);
  const leaseCostRappen = lease?.accruedCostRappen || 0;
  const totalCostRappen = acquisitionCostRappen + energyCostRappen + eventCostRappen + tireCostRappen + vignetteCostRappen + leaseCostRappen;
  const initialManualOdometer = mileage.initialOdometer.source === "manual"
    ? mileage.initialOdometer.odometerKm : null;
  const trackedDistanceKm = mileage.mode === "odometer" && initialManualOdometer != null && mileage.currentOdometerKm != null
    ? Math.max(0, mileage.currentOdometerKm - initialManualOdometer)
    : mileage.trackedDistanceKm;
  return {
    vehicleId, acquisitionCostRappen, energyCostRappen, eventCostRappen, tireCostRappen, vignetteCostRappen, leaseCostRappen, totalCostRappen,
    trackedDistanceKm, unknownEnergyCostCount,
    costPerKmRappen: unknownEnergyCostCount === 0 && trackedDistanceKm > 0 ? Math.round(totalCostRappen / trackedDistanceKm) : null
  };
}

export async function getVehicleFleetSummary(context: HouseholdContext): Promise<VehicleFleetSummary> {
  await lockVehiclesHousehold(context);

  const vehicles = await queryVehiclesDatabase<{ id: number; name: string }>(
    context,
    "SELECT id,name FROM vehicles ORDER BY created_at DESC,id DESC"
  );
  const possibleEntries = await mapVehiclesSequentially(vehicles.rows, async (vehicle) => {
    const vehicleId = asNumber(vehicle.id);
    const [costs, events, tires, documents, lease] = [
      await getVehicleCostSummary(context, vehicleId),
      await getVehicleEvents(context, vehicleId),
      await getVehicleTires(context, vehicleId),
      await getVehicleDocuments(context, vehicleId),
      await getVehicleLease(context, vehicleId)
    ] as const;
    if (!costs || !events || !tires || !documents) return null;
    const tireWarningCount = tires.sets.filter((set) => set.distanceWarning || set.ageWarning).length;
    const vignetteReminderCount = documents.vignettes.filter((vignette) => vignette.reminderDue).length;
    const serviceDue = events.serviceReminderDue;
    const leaseWarning = lease?.warning || false;
    const attentionCount = Number(serviceDue) + tireWarningCount + vignetteReminderCount + Number(leaseWarning);
    return {
      vehicleId,
      name: String(vehicle.name),
      totalCostRappen: costs.totalCostRappen,
      unknownEnergyCostCount: costs.unknownEnergyCostCount ?? 0,
      trackedDistanceKm: costs.trackedDistanceKm,
      costPerKmRappen: costs.costPerKmRappen,
      serviceDue,
      tireWarningCount,
      vignetteReminderCount,
      leaseWarning,
      attentionCount
    } satisfies VehicleFleetEntrySummary;
  });
  const entries = possibleEntries.filter((entry) => entry != null);
  const totalCostRappen = entries.reduce((sum, entry) => sum + entry.totalCostRappen, 0);
  const unknownEnergyCostCount = entries.reduce((sum, entry) => sum + (entry.unknownEnergyCostCount ?? 0), 0);
  const totalTrackedDistanceKm = entries.reduce((sum, entry) => sum + entry.trackedDistanceKm, 0);
  const serviceDueCount = entries.filter((entry) => entry.serviceDue).length;
  const tireWarningCount = entries.reduce((sum, entry) => sum + entry.tireWarningCount, 0);
  const vignetteReminderCount = entries.reduce((sum, entry) => sum + entry.vignetteReminderCount, 0);
  const leaseWarningCount = entries.filter((entry) => entry.leaseWarning).length;
  return {
    vehicleCount: entries.length,
    totalCostRappen,
    unknownEnergyCostCount,
    totalTrackedDistanceKm,
    costPerKmRappen: unknownEnergyCostCount === 0 && totalTrackedDistanceKm > 0 ? Math.round(totalCostRappen / totalTrackedDistanceKm) : null,
    serviceDueCount,
    tireWarningCount,
    vignetteReminderCount,
    leaseWarningCount,
    attentionCount: serviceDueCount + tireWarningCount + vignetteReminderCount + leaseWarningCount,
    entries
  };
}
