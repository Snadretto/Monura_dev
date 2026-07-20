"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { requestJson } from "@/lib/client/api-client";
import { VehicleEventsPanel } from "@/components/modules/vehicles/vehicle-events-panel";
import { VehicleTiresPanel } from "@/components/modules/vehicles/vehicle-tires-panel";
import { VehicleDocumentsPanel } from "@/components/modules/vehicles/vehicle-documents-panel";
import { VehicleLeasePanel } from "@/components/modules/vehicles/vehicle-lease-panel";
import { VehicleTechnicalPanel } from "@/components/modules/vehicles/vehicle-technical-panel";
import { VehicleOcrPanel } from "@/components/modules/vehicles/vehicle-ocr-panel";
import type {
  Vehicle,
  VehicleCostSummary,
  VehicleEnergyEntryType,
  VehicleEnergySummary,
  VehicleEnergyUnit,
  VehicleMileageMode,
  VehicleMileageSummary
} from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The vehicle history request failed.";
}

function defaultEnergy(vehicle: Vehicle): { type: VehicleEnergyEntryType; unit: VehicleEnergyUnit } {
  switch (vehicle.energyType) {
    case "electric":
    case "plug_in_hybrid":
      return { type: "electric", unit: "kwh" };
    case "diesel":
      return { type: "diesel", unit: "l" };
    case "lpg":
      return { type: "lpg", unit: "l" };
    case "cng":
      return { type: "cng", unit: "kg" };
    case "hydrogen":
      return { type: "hydrogen", unit: "kg" };
    default:
      return { type: "petrol", unit: "l" };
  }
}

function unitForEnergy(type: VehicleEnergyEntryType): VehicleEnergyUnit {
  if (type === "electric") return "kwh";
  if (type === "cng" || type === "hydrogen") return "kg";
  return "l";
}

type VehicleActivityPanelProps = {
  vehicle: Vehicle;
  onClose: () => void;
};

export function VehicleActivityPanel({ vehicle, onClose }: VehicleActivityPanelProps) {
  const initialEnergy = defaultEnergy(vehicle);
  const [mileage, setMileage] = useState<VehicleMileageSummary | null>(null);
  const [energy, setEnergy] = useState<VehicleEnergySummary | null>(null);
  const [costs, setCosts] = useState<VehicleCostSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [eventRefreshToken, setEventRefreshToken] = useState(0);
  const [mileageForm, setMileageForm] = useState({
    occurred_on: today(),
    entry_type: (
      vehicle.energyType !== "none" && vehicle.energyType !== "human"
        ? "odometer"
        : vehicle.acquisitionOdometerKm == null ? "distance" : "odometer"
    ) as VehicleMileageMode,
    odometer_km: "",
    distance_km: "",
    notes: ""
  });
  const [energyForm, setEnergyForm] = useState({
    occurred_on: today(),
    odometer_km: "",
    energy_type: initialEnergy.type,
    quantity: "",
    unit: initialEnergy.unit,
    total_cost: "",
    is_full: false,
    notes: ""
  });

  const energyRelevant = vehicle.energyType !== "none" && vehicle.energyType !== "human";
  const hasInitialOdometer = mileage?.entries.some(
    (entry) => entry.source === "manual" && entry.entryType === "odometer"
  ) || false;

  async function loadHistories(signal?: AbortSignal): Promise<void> {
    const [mileagePayload, energyPayload, costPayload] = await Promise.all([
      requestJson<{ mileage: VehicleMileageSummary }>(`/api/vehicles/${vehicle.id}/mileage`, { signal }),
      requestJson<{ energy: VehicleEnergySummary }>(`/api/vehicles/${vehicle.id}/energy`, { signal }),
      requestJson<{ costs: VehicleCostSummary }>(`/api/vehicles/${vehicle.id}/costs`, { signal })
    ]);
    if (signal?.aborted) return;
    setMileage(mileagePayload.mileage);
    setEnergy(energyPayload.energy);
    setCosts(costPayload.costs);
    if (mileagePayload.mileage.mode) {
      setMileageForm((current) => ({ ...current, entry_type: mileagePayload.mileage.mode! }));
    }
  }

  async function loadCosts(): Promise<void> {
    setCosts((await requestJson<{ costs: VehicleCostSummary }>(`/api/vehicles/${vehicle.id}/costs`)).costs);
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setNotice(null);
    void loadHistories(controller.signal)
      .catch((error) => {
        if (!controller.signal.aborted) setNotice(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [vehicle.id]);

  async function addMileage(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    const entryType = mileage?.mode || mileageForm.entry_type;
    const requestBody = entryType === "odometer"
      ? {
          occurred_on: mileageForm.occurred_on,
          entry_type: entryType,
          odometer_km: mileageForm.odometer_km,
          notes: mileageForm.notes
        }
      : {
          occurred_on: mileageForm.occurred_on,
          entry_type: entryType,
          distance_km: mileageForm.distance_km,
          notes: mileageForm.notes
        };
    setPending(true);
    setNotice(null);
    try {
      const payload = await requestJson<{ mileage: VehicleMileageSummary }>(
        `/api/vehicles/${vehicle.id}/mileage`,
        { method: "POST", body: JSON.stringify(requestBody) }
      );
      setMileage(payload.mileage);
      await loadCosts();
      setMileageForm((current) => ({
        ...current,
        entry_type: payload.mileage.mode || current.entry_type,
        odometer_km: "",
        distance_km: "",
        notes: ""
      }));
      setNotice("Mileage entry added.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function addEnergy(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const payload = await requestJson<{ energy: VehicleEnergySummary }>(
        `/api/vehicles/${vehicle.id}/energy`,
        { method: "POST", body: JSON.stringify(energyForm) }
      );
      setEnergy(payload.energy);
      const mileagePayload = await requestJson<{ mileage: VehicleMileageSummary }>(
        `/api/vehicles/${vehicle.id}/mileage`
      );
      setMileage(mileagePayload.mileage);
      await loadCosts();
      setEnergyForm((current) => ({
        ...current,
        odometer_km: "",
        quantity: "",
        total_cost: "",
        is_full: false,
        notes: ""
      }));
      setNotice("Energy entry added.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function removeMileage(entryId: number): Promise<void> {
    if (pending || !window.confirm("Delete this mileage entry?")) return;
    setPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/mileage/${entryId}`, { method: "DELETE" });
      const payload = await requestJson<{ mileage: VehicleMileageSummary }>(`/api/vehicles/${vehicle.id}/mileage`);
      setMileage(payload.mileage);
      setNotice("Mileage entry deleted.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function removeEnergy(entryId: number): Promise<void> {
    if (pending || !window.confirm("Delete this energy entry?")) return;
    setPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/energy/${entryId}`, { method: "DELETE" });
      const payload = await requestJson<{ energy: VehicleEnergySummary }>(`/api/vehicles/${vehicle.id}/energy`);
      setEnergy(payload.energy);
      await loadCosts();
      setNotice("Energy entry deleted.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="vehicle-activity-panel" aria-label={`${vehicle.name} history`}>
      <div className="panel-heading">
        <div>
          <p className="panel-kicker">Vehicle history</p>
          <h2>{vehicle.name}</h2>
          <p className="vehicle-activity-copy">Record dated mileage and every fuel or charging stop.</p>
        </div>
        <button className="action-chip" type="button" onClick={onClose}>Close history</button>
      </div>

      {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
      {!loading && costs ? <section className="vehicle-cost-overview" aria-label="Vehicle cost per kilometre">
        <div><span>Total vehicle costs</span><strong>{CHF.format(costs.totalCostRappen / 100)}</strong></div>
        <div><span>Cost per kilometre</span><strong>{costs.costPerKmRappen == null ? "—" : CHF.format(costs.costPerKmRappen / 100)}</strong></div>
        <div><span>Calculation distance</span><strong>{costs.trackedDistanceKm.toLocaleString("en-CH")} km</strong></div>
        <small>Purchase {CHF.format(costs.acquisitionCostRappen / 100)} · Energy {CHF.format(costs.energyCostRappen / 100)} · Events {CHF.format(costs.eventCostRappen / 100)} · Tires {CHF.format(costs.tireCostRappen / 100)} · Vignettes {CHF.format(costs.vignetteCostRappen / 100)} · Leasing paid {CHF.format((costs.leaseCostRappen || 0) / 100)} · Distance starts at the manually recorded initial odometer.</small>
      </section> : null}
      {loading ? <article className="empty-state"><strong>Loading vehicle history...</strong></article> : (
        <div className="vehicle-activity-columns">
          <section className="vehicle-activity-section" aria-label="Mileage history">
            <div className="vehicle-activity-summary">
              <div><span>Tracked distance</span><strong>{(mileage?.trackedDistanceKm || 0).toLocaleString("en-CH")} km</strong></div>
              <div><span>Current odometer reading</span><strong>{mileage?.currentOdometerKm == null ? "—" : `${mileage.currentOdometerKm.toLocaleString("en-CH")} km`}</strong></div>
            </div>
            {energyRelevant && hasInitialOdometer ? (
              <article className="vehicle-activity-form vehicle-activity-guidance">
                <h3>Initial odometer recorded</h3>
                <p>Further mileage progress is recorded with the odometer reading on each fuel or charging entry.</p>
              </article>
            ) : <form className="vehicle-activity-form" onSubmit={(event) => void addMileage(event)}>
              <h3>Add mileage</h3>
              <div className="form-grid">
                <label><span>Date</span><input type="date" required value={mileageForm.occurred_on} onChange={(event) => setMileageForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                {energyRelevant ? <label><span>Tracking mode</span><input value="Initial odometer reading" disabled /></label> : <label><span>Tracking mode</span><select disabled={mileage?.mode != null} value={mileage?.mode || mileageForm.entry_type} onChange={(event) => setMileageForm((current) => ({ ...current, entry_type: event.target.value as VehicleMileageMode, odometer_km: "", distance_km: "" }))}><option value="odometer">Odometer reading</option><option value="distance">Driven distance</option></select></label>}
                {(mileage?.mode || mileageForm.entry_type) === "odometer" ? <label><span>Odometer reading (km)</span><input key="odometer" type="number" min="0" step="0.001" required value={mileageForm.odometer_km} onChange={(event) => setMileageForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label> : <label><span>Driven distance (km)</span><input key="distance" type="number" min="0.001" step="0.001" required value={mileageForm.distance_km} onChange={(event) => setMileageForm((current) => ({ ...current, distance_km: event.target.value }))} /></label>}
              </div>
              <label><span>Notes</span><input value={mileageForm.notes} onChange={(event) => setMileageForm((current) => ({ ...current, notes: event.target.value }))} /></label>
              <button className="button button-primary" type="submit" disabled={pending}>{energyRelevant ? "Save initial odometer" : "Add mileage"}</button>
            </form>}
            <div className="vehicle-history-list">
              {mileage?.entries.length ? mileage.entries.map((entry) => <article className="vehicle-history-entry" key={`${entry.source}-${entry.id}`}><div><strong>{entry.entryType === "odometer" ? `${entry.odometerKm?.toLocaleString("en-CH")} km` : `${entry.distanceKm?.toLocaleString("en-CH")} km`}</strong><span>{entry.occurredOn} · +{entry.deltaKm.toLocaleString("en-CH")} km · {entry.source === "energy" ? "Fuel/charge entry" : "Manual entry"}</span>{entry.notes ? <p>{entry.notes}</p> : null}</div>{entry.source === "manual" && !mileage.entries.some((candidate) => candidate.source === "energy") ? <button className="action-chip" type="button" disabled={pending} onClick={() => void removeMileage(entry.id)}>Delete</button> : null}</article>) : <p className="vehicle-empty-copy">No mileage entries yet.</p>}
            </div>
          </section>

          <section className="vehicle-activity-section" aria-label="Energy history">
            <div className="vehicle-activity-summary">
              <div><span>Energy costs</span><strong>{CHF.format((energy?.totalCostRappen || 0) / 100)}</strong></div>
              <div><span>Latest consumption</span><strong>{energy?.latestConsumptionPer100Km == null ? "—" : `${energy.latestConsumptionPer100Km.toLocaleString("en-CH")} / 100 km`}</strong></div>
            </div>
            {energyRelevant && hasInitialOdometer ? <form className="vehicle-activity-form" onSubmit={(event) => void addEnergy(event)}>
              <h3>Add fuel or charge</h3>
              <div className="form-grid">
                <label><span>Date</span><input type="date" required value={energyForm.occurred_on} onChange={(event) => setEnergyForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                <label><span>Energy</span><select value={energyForm.energy_type} onChange={(event) => { const type = event.target.value as VehicleEnergyEntryType; setEnergyForm((current) => ({ ...current, energy_type: type, unit: unitForEnergy(type) })); }}><option value="petrol">Petrol</option><option value="diesel">Diesel</option><option value="electric">Electricity</option><option value="lpg">LPG</option><option value="cng">CNG</option><option value="hydrogen">Hydrogen</option><option value="other">Other</option></select></label>
                <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" required value={energyForm.odometer_km} onChange={(event) => setEnergyForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label>
                <label><span>Quantity ({energyForm.unit})</span><input type="number" min="0.001" step="0.001" required value={energyForm.quantity} onChange={(event) => setEnergyForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
                <label><span>Total cost (CHF)</span><input type="number" min="0" step="0.01" value={energyForm.total_cost} onChange={(event) => setEnergyForm((current) => ({ ...current, total_cost: event.target.value }))} /></label>
                <label className="vehicle-checkbox"><input type="checkbox" checked={energyForm.is_full} onChange={(event) => setEnergyForm((current) => ({ ...current, is_full: event.target.checked }))} /><span>Full tank / full charge</span></label>
              </div>
              <label><span>Notes</span><input value={energyForm.notes} onChange={(event) => setEnergyForm((current) => ({ ...current, notes: event.target.value }))} /></label>
              <button className="button button-primary" type="submit" disabled={pending}>Add energy entry</button>
            </form> : energyRelevant ? <article className="empty-state"><strong>Initial odometer required.</strong><p>Record the one-time starting odometer above before adding fuel or charging entries.</p></article> : <article className="empty-state"><strong>Energy tracking is not applicable.</strong><p>Change the vehicle energy type to enable fuel or charging entries.</p></article>}
            <div className="vehicle-history-list">
              {energy?.entries.length ? energy.entries.map((entry) => <article className="vehicle-history-entry" key={entry.id}><div><strong>{entry.quantity.toLocaleString("en-CH")} {entry.unit} · {CHF.format(entry.totalCostRappen / 100)}</strong><span>{entry.occurredOn}{entry.odometerKm == null ? "" : ` · ${entry.odometerKm.toLocaleString("en-CH")} km`}</span>{entry.consumptionPer100Km != null ? <p>{entry.consumptionPer100Km.toLocaleString("en-CH")} {entry.unit}/100 km</p> : null}</div><button className="action-chip" type="button" disabled={pending} onClick={() => void removeEnergy(entry.id)}>Delete</button></article>) : <p className="vehicle-empty-copy">No energy entries yet.</p>}
            </div>
          </section>
        </div>
      )}
      {!loading ? <VehicleEventsPanel key={eventRefreshToken} vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleTechnicalPanel vehicle={vehicle} /> : null}
      {!loading ? <VehicleTiresPanel vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleDocumentsPanel vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleOcrPanel vehicle={vehicle} onConfirmed={() => { setEventRefreshToken((current) => current + 1); void loadCosts(); }} /> : null}
      {!loading && vehicle.ownershipType === "leased" ? <VehicleLeasePanel vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
    </section>
  );
}
