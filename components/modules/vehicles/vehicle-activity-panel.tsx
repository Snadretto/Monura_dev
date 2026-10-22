"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import { VehicleEventsPanel } from "@/components/modules/vehicles/vehicle-events-panel";
import { VehicleTiresPanel } from "@/components/modules/vehicles/vehicle-tires-panel";
import { VehicleDocumentsPanel } from "@/components/modules/vehicles/vehicle-documents-panel";
import { VehicleLeasePanel } from "@/components/modules/vehicles/vehicle-lease-panel";
import { VehicleTechnicalPanel } from "@/components/modules/vehicles/vehicle-technical-panel";
import { VehicleOcrPanel } from "@/components/modules/vehicles/vehicle-ocr-panel";
import { VehiclePeriodicEnergyForm } from "@/components/modules/vehicles/vehicle-periodic-energy-form";
import type {
  Vehicle,
  VehicleCostSummary,
  VehicleEnergyEntry,
  VehicleEnergyEntryType,
  VehicleEnergySummary,
  VehicleEnergyUnit,
  VehicleMileageAnalysis,
  VehicleMileageEntry,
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
  const requestJson = useVehicleApi();
  const initialEnergy = defaultEnergy(vehicle);
  const [mileage, setMileage] = useState<VehicleMileageSummary | null>(null);
  const [energy, setEnergy] = useState<VehicleEnergySummary | null>(null);
  const [costs, setCosts] = useState<VehicleCostSummary | null>(null);
  const [analysis, setAnalysis] = useState<VehicleMileageAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [eventRefreshToken, setEventRefreshToken] = useState(0);
  const [analysisForm, setAnalysisForm] = useState({ from: "", to: "" });
  const [editingMileageId, setEditingMileageId] = useState<number | null>(null);
  const [mileageEditForm, setMileageEditForm] = useState({ occurred_on: "", entry_type: "odometer" as VehicleMileageMode, odometer_km: "", distance_km: "", notes: "" });
  const [editingEnergyId, setEditingEnergyId] = useState<number | null>(null);
  const [energyEditForm, setEnergyEditForm] = useState({ occurred_on: "", odometer_km: "", energy_type: initialEnergy.type, quantity: "", unit: initialEnergy.unit, total_cost: "", is_full: false, notes: "" });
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
  const initialOdometer = mileage?.initialOdometer;
  const hasInitialOdometer = (initialOdometer?.occurredOn != null && initialOdometer.odometerKm != null);

  function prefillInitialOdometer(summary: VehicleMileageSummary): void {
    if (energyRelevant && summary.initialOdometer?.source !== "manual" &&
        (summary.initialOdometer?.occurredOn == null || summary.initialOdometer.odometerKm == null)) {
      setMileageForm((current) => ({
        ...current,
        entry_type: "odometer",
        occurred_on: summary.initialOdometer?.occurredOn || "",
        odometer_km: summary.initialOdometer?.odometerKm?.toString() ?? ""
      }));
    } else if (summary.mode) {
      setMileageForm((current) => ({ ...current, entry_type: summary.mode! }));
    }
  }

  async function loadHistories(signal?: AbortSignal): Promise<void> {
    const [mileagePayload, energyPayload, costPayload, analysisPayload] = await Promise.all([
      requestJson<{ mileage: VehicleMileageSummary }>(`/api/vehicles/${vehicle.id}/mileage`, { signal }),
      requestJson<{ energy: VehicleEnergySummary }>(`/api/vehicles/${vehicle.id}/energy`, { signal }),
      requestJson<{ costs: VehicleCostSummary }>(`/api/vehicles/${vehicle.id}/costs`, { signal }),
      requestJson<{ analysis: VehicleMileageAnalysis }>(`/api/vehicles/${vehicle.id}/mileage/analysis`, { signal })
    ]);
    if (signal?.aborted) return;
    setMileage(mileagePayload.mileage);
    setEnergy(energyPayload.energy);
    setCosts(costPayload.costs);
    setAnalysis(analysisPayload.analysis);
    prefillInitialOdometer(mileagePayload.mileage);
  }

  async function loadCosts(): Promise<void> {
    setCosts((await requestJson<{ costs: VehicleCostSummary }>(`/api/vehicles/${vehicle.id}/costs`)).costs);
  }

  async function loadAnalysis(from = analysisForm.from, to = analysisForm.to): Promise<void> {
    const query = new URLSearchParams();
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    const suffix = query.size ? `?${query.toString()}` : "";
    setAnalysis((await requestJson<{ analysis: VehicleMileageAnalysis }>(`/api/vehicles/${vehicle.id}/mileage/analysis${suffix}`)).analysis);
  }

  async function refreshMileageAndAnalysis(prefillInitial = false): Promise<void> {
    const [mileagePayload, analysisPayload] = await Promise.all([
      requestJson<{ mileage: VehicleMileageSummary }>(`/api/vehicles/${vehicle.id}/mileage`),
      requestJson<{ analysis: VehicleMileageAnalysis }>(`/api/vehicles/${vehicle.id}/mileage/analysis${analysisForm.from || analysisForm.to ? `?${new URLSearchParams(Object.entries(analysisForm).filter(([, value]) => value)).toString()}` : ""}`)
    ]);
    setMileage(mileagePayload.mileage);
    setAnalysis(analysisPayload.analysis);
    if (prefillInitial) prefillInitialOdometer(mileagePayload.mileage);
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
      await loadAnalysis();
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
      await refreshMileageAndAnalysis();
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
      await refreshMileageAndAnalysis();
      await loadCosts();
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
      await refreshMileageAndAnalysis();
      await loadCosts();
      setNotice("Energy entry deleted.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  function startMileageEdit(entry: VehicleMileageEntry): void {
    setEditingMileageId(entry.id);
    setMileageEditForm({
      occurred_on: entry.occurredOn,
      entry_type: entry.entryType,
      odometer_km: entry.odometerKm?.toString() || "",
      distance_km: entry.distanceKm?.toString() || "",
      notes: entry.notes
    });
  }

  async function saveMileageEdit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || editingMileageId == null) return;
    setPending(true);
    try {
      const body = mileageEditForm.entry_type === "odometer"
        ? { occurred_on: mileageEditForm.occurred_on, entry_type: "odometer", odometer_km: mileageEditForm.odometer_km, notes: mileageEditForm.notes }
        : { occurred_on: mileageEditForm.occurred_on, entry_type: "distance", distance_km: mileageEditForm.distance_km, notes: mileageEditForm.notes };
      const payload = await requestJson<{ mileage: VehicleMileageSummary }>(`/api/vehicles/${vehicle.id}/mileage/${editingMileageId}`, { method: "PUT", body: JSON.stringify(body) });
      setMileage(payload.mileage);
      setEditingMileageId(null);
      await Promise.all([loadAnalysis(), loadCosts()]);
      setNotice("Mileage entry updated.");
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setPending(false); }
  }

  function startEnergyEdit(entry: VehicleEnergyEntry): void {
    setEditingEnergyId(entry.id);
    setEnergyEditForm({
      occurred_on: entry.occurredOn,
      odometer_km: entry.odometerKm?.toString() || "",
      energy_type: entry.energyType,
      quantity: entry.quantity?.toString() ?? "",
      unit: entry.unit,
      total_cost: entry.totalCostRappen == null ? "" : (entry.totalCostRappen / 100).toFixed(2),
      is_full: entry.isFull,
      notes: entry.notes
    });
  }

  async function saveEnergyEdit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending || editingEnergyId == null) return;
    setPending(true);
    try {
      const payload = await requestJson<{ energy: VehicleEnergySummary }>(`/api/vehicles/${vehicle.id}/energy/${editingEnergyId}`, { method: "PUT", body: JSON.stringify(energyEditForm) });
      setEnergy(payload.energy);
      setEditingEnergyId(null);
      await Promise.all([refreshMileageAndAnalysis(), loadCosts()]);
      setNotice("Energy entry updated.");
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setPending(false); }
  }

  async function saveElectricityPeriod(summary: VehicleEnergySummary): Promise<void> {
    setEnergy(summary);
    setEditingEnergyId(null);
    await loadCosts();
    setNotice("Electricity period saved.");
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
      {!loading && costs ? <section className="vehicle-cost-overview vehicle-section-accent vehicle-section-accent--costs" aria-label="Vehicle cost per kilometre">
        <div><span>{costs.unknownEnergyCostCount ? "Recorded vehicle costs" : "Total vehicle costs"}</span><strong>{CHF.format(costs.totalCostRappen / 100)}</strong></div>
        <div><span>Cost per kilometre</span><strong>{costs.costPerKmRappen == null ? "—" : CHF.format(costs.costPerKmRappen / 100)}</strong></div>
        <div><span>Calculation distance</span><strong>{costs.trackedDistanceKm.toLocaleString("en-CH")} km</strong></div>
        <small>Purchase {CHF.format(costs.acquisitionCostRappen / 100)} · Energy {CHF.format(costs.energyCostRappen / 100)} · Events {CHF.format(costs.eventCostRappen / 100)} · Tires {CHF.format(costs.tireCostRappen / 100)} · Vignettes {CHF.format(costs.vignetteCostRappen / 100)} · Leasing paid {CHF.format((costs.leaseCostRappen || 0) / 100)} · Distance uses the initial odometer or recorded distance entries.</small>
        {costs.unknownEnergyCostCount ? <p>{costs.unknownEnergyCostCount} energy entries have unknown costs. The sum includes known amounts only; cost per kilometre is unavailable.</p> : null}
      </section> : null}
      {loading ? <article className="empty-state"><strong>Loading vehicle history...</strong></article> : (
        <div className="vehicle-activity-columns">
          <section className="vehicle-activity-section vehicle-section-accent vehicle-section-accent--mileage" aria-label="Mileage history">
            <div className="vehicle-activity-summary">
              <div><span>Tracked distance</span><strong>{(mileage?.trackedDistanceKm || 0).toLocaleString("en-CH")} km</strong></div>
              <div><span>Current odometer reading</span><strong>{mileage?.currentOdometerKm == null ? "—" : `${mileage.currentOdometerKm.toLocaleString("en-CH")} km`}</strong></div>
            </div>
            {energyRelevant && hasInitialOdometer ? (
              <article className="vehicle-activity-form vehicle-activity-guidance">
                <h3>Initial odometer recorded</h3>
                {initialOdometer?.odometerKm != null ? <p>{initialOdometer.odometerKm.toLocaleString("en-CH")} km · {initialOdometer.occurredOn} · {initialOdometer.source === "lease" ? "From lease contract" : initialOdometer.source === "acquisition" ? "From acquisition details" : "Manual initial reading"}</p> : null}
                {initialOdometer && initialOdometer.source !== "manual" ? <small>No separate initial entry is needed. To correct the starting values, edit the {initialOdometer.source === "lease" ? "lease contract" : "vehicle acquisition details"}.</small> : null}
                <p>Add later odometer readings below, independently of fuel or charging entries.</p>
              </article>
            ) : null}
            <form className="vehicle-activity-form" aria-label="Add mileage" onSubmit={(event) => void addMileage(event)}>
              <h3>Add mileage</h3>
              {energyRelevant && !hasInitialOdometer ? <p>Complete the starting date and odometer. Known acquisition or lease values are prefilled; an unknown reading stays empty.</p> : null}
              <div className="form-grid">
                <label><span>Date</span><input type="date" required value={mileageForm.occurred_on} onChange={(event) => setMileageForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                {energyRelevant ? <label><span>Tracking mode</span><input value={hasInitialOdometer ? "Odometer reading" : "Initial odometer reading"} disabled /></label> : <label><span>Tracking mode</span><select disabled={mileage?.mode != null} value={mileage?.mode || mileageForm.entry_type} onChange={(event) => setMileageForm((current) => ({ ...current, entry_type: event.target.value as VehicleMileageMode, odometer_km: "", distance_km: "" }))}><option value="odometer">Odometer reading</option><option value="distance">Driven distance</option></select></label>}
                {(mileage?.mode || mileageForm.entry_type) === "odometer" ? <label><span>Odometer reading (km)</span><input key="odometer" type="number" min="0" step="0.001" required value={mileageForm.odometer_km} onChange={(event) => setMileageForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label> : <label><span>Driven distance (km)</span><input key="distance" type="number" min="0.001" step="0.001" required value={mileageForm.distance_km} onChange={(event) => setMileageForm((current) => ({ ...current, distance_km: event.target.value }))} /></label>}
              </div>
              <label><span>Notes</span><input value={mileageForm.notes} onChange={(event) => setMileageForm((current) => ({ ...current, notes: event.target.value }))} /></label>
              <button className="button button-primary" type="submit" disabled={pending}>{energyRelevant && !hasInitialOdometer ? "Save initial odometer" : "Add mileage"}</button>
            </form>
            <form className="vehicle-activity-form vehicle-feature-card--analysis" onSubmit={(event) => { event.preventDefault(); void loadAnalysis().catch((error) => setNotice(errorMessage(error))); }}>
              <h3>Mileage analysis</h3>
              <div className="form-grid">
                <label><span>From</span><input type="date" value={analysisForm.from} onChange={(event) => setAnalysisForm((current) => ({ ...current, from: event.target.value }))} /></label>
                <label><span>To</span><input type="date" value={analysisForm.to} onChange={(event) => setAnalysisForm((current) => ({ ...current, to: event.target.value }))} /></label>
              </div>
              <div className="vehicle-actions">
                <button className="button button-secondary" disabled={pending}>Analyze period</button>
                <button className="action-chip" type="button" disabled={pending} onClick={() => { setAnalysisForm({ from: "", to: "" }); void loadAnalysis("", "").catch((error) => setNotice(errorMessage(error))); }}>Entire history</button>
              </div>
              <div className="vehicle-activity-summary">
                <div><span>Period distance</span><strong>{(analysis?.distanceKm || 0).toLocaleString("en-CH")} km</strong></div>
                <div><span>Average / day</span><strong>{analysis?.averageKmPerDay == null ? "—" : `${analysis.averageKmPerDay.toLocaleString("en-CH", { maximumFractionDigits: 2 })} km`}</strong></div>
                <div><span>Average / month</span><strong>{analysis?.averageKmPerMonth == null ? "—" : `${analysis.averageKmPerMonth.toLocaleString("en-CH", { maximumFractionDigits: 1 })} km`}</strong></div>
              </div>
              <small>{analysis?.emptyReason === "before_ownership"
                ? `No mileage period: the selected dates are before ownership/lease start (${analysis.ownershipStartOn}).`
                : analysis?.from && analysis.to ? `Effective period: ${analysis.from} – ${analysis.to} · ${analysis.calendarDays} calendar days · ${analysis.recordedDays} recorded days` : "No mileage period available for these dates."}</small>
              {analysis?.ownershipStartOn ? <small>Analysis starts no earlier than ownership/lease start: {analysis.ownershipStartOn}.</small> : null}
            </form>
            <div className="vehicle-history-list">
              {mileage?.entries.length ? mileage.entries.map((entry) => entry.source === "manual" && editingMileageId === entry.id ? <form className="vehicle-activity-form" key={`edit-${entry.id}`} onSubmit={(event) => void saveMileageEdit(event)}>
                <h3>Edit mileage entry</h3>
                <div className="form-grid">
                  <label><span>Date</span><input required type="date" value={mileageEditForm.occurred_on} onChange={(event) => setMileageEditForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                  {entry.entryType === "odometer" ? <label><span>Odometer reading (km)</span><input required type="number" min="0" step="0.001" value={mileageEditForm.odometer_km} onChange={(event) => setMileageEditForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label> : <label><span>Driven distance (km)</span><input required type="number" min="0.001" step="0.001" value={mileageEditForm.distance_km} onChange={(event) => setMileageEditForm((current) => ({ ...current, distance_km: event.target.value }))} /></label>}
                </div>
                <label><span>Notes</span><input value={mileageEditForm.notes} onChange={(event) => setMileageEditForm((current) => ({ ...current, notes: event.target.value }))} /></label>
                <div className="vehicle-actions"><button className="button button-primary" disabled={pending}>Save mileage entry</button><button className="action-chip" type="button" onClick={() => setEditingMileageId(null)}>Cancel</button></div>
              </form> : <article className="vehicle-history-entry" key={`${entry.source}-${entry.id}`}><div><strong>{entry.entryType === "odometer" ? `${entry.odometerKm?.toLocaleString("en-CH")} km` : `${entry.distanceKm?.toLocaleString("en-CH")} km`}</strong><span>{entry.occurredOn} · +{entry.deltaKm.toLocaleString("en-CH")} km · {entry.source === "energy" ? "Fuel/charge entry" : "Manual entry"}</span>{entry.notes ? <p>{entry.notes}</p> : null}</div>{entry.source === "manual" ? <div className="vehicle-actions"><button className="action-chip" type="button" disabled={pending} onClick={() => startMileageEdit(entry)}>Edit</button>{!(energyRelevant && entry.isInitial && mileage.entries.length > 1) ? <button className="action-chip" type="button" disabled={pending} onClick={() => void removeMileage(entry.id)}>Delete</button> : null}</div> : null}</article>) : <p className="vehicle-empty-copy">No mileage entries yet.</p>}
            </div>
          </section>

          <section className="vehicle-activity-section vehicle-section-accent vehicle-section-accent--energy" aria-label="Energy history">
            <div className="vehicle-activity-summary">
              <div><span>{energy?.unknownCostCount ? "Known energy costs" : "Energy costs"}</span><strong>{CHF.format((energy?.totalCostRappen || 0) / 100)}</strong></div>
              <div><span>Latest consumption</span><strong>{energy?.latestConsumptionPer100Km == null ? "—" : `${energy.latestConsumptionPer100Km.toLocaleString("en-CH")} / 100 km`}</strong></div>
            </div>
            {energy?.entries.some((entry) => entry.quantity == null) ? <p className="vehicle-empty-copy">Some energy quantities are unknown. Consumption is unavailable for affected intervals until a complete interval between full tanks or charges is recorded.</p> : null}
            {energy?.unknownCostCount ? <p className="vehicle-empty-copy">Unknown costs are excluded from the recorded sum. Enter 0 only for known free energy.</p> : null}
            {energy?.hasPeriodicElectricity ? <p className="vehicle-empty-copy">Electricity consumption per 100 km is unavailable while period totals are used: free charging or other energy may be missing. Recorded costs are included once; mileage is unchanged.</p> : null}
            {energyRelevant && hasInitialOdometer ? <form className="vehicle-activity-form" onSubmit={(event) => void addEnergy(event)}>
              <h3>Add fuel or charge</h3>
              <small>Leave quantity or cost empty when unknown. Enter 0 CHF for known free energy.</small>
              <div className="form-grid">
                <label><span>Date</span><input type="date" required value={energyForm.occurred_on} onChange={(event) => setEnergyForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                <label><span>Energy</span><select value={energyForm.energy_type} onChange={(event) => { const type = event.target.value as VehicleEnergyEntryType; setEnergyForm((current) => ({ ...current, energy_type: type, unit: unitForEnergy(type) })); }}><option value="petrol">Petrol</option><option value="diesel">Diesel</option><option value="electric">Electricity</option><option value="lpg">LPG</option><option value="cng">CNG</option><option value="hydrogen">Hydrogen</option><option value="other">Other</option></select></label>
                <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" required value={energyForm.odometer_km} onChange={(event) => setEnergyForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label>
                <label><span>Quantity ({energyForm.unit})</span><input type="number" min="0.001" step="0.001" value={energyForm.quantity} onChange={(event) => setEnergyForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
                <label><span>Total cost (CHF)</span><input type="number" min="0" step="0.01" value={energyForm.total_cost} onChange={(event) => setEnergyForm((current) => ({ ...current, total_cost: event.target.value }))} /></label>
                <label className="vehicle-checkbox"><input type="checkbox" checked={energyForm.is_full} onChange={(event) => setEnergyForm((current) => ({ ...current, is_full: event.target.checked }))} /><span>Full tank / full charge</span></label>
              </div>
              <label><span>Notes</span><input value={energyForm.notes} onChange={(event) => setEnergyForm((current) => ({ ...current, notes: event.target.value }))} /></label>
              <button className="button button-primary" type="submit" disabled={pending}>Add energy entry</button>
            </form> : energyRelevant ? <article className="empty-state"><strong>Initial odometer required.</strong><p>Record the one-time starting odometer above before adding fuel or charging entries.</p></article> : <article className="empty-state"><strong>Energy tracking is not applicable.</strong><p>Change the vehicle energy type to enable fuel or charging entries.</p></article>}
            {editingEnergyId == null && (vehicle.energyType === "plug_in_hybrid" || vehicle.energyType === "electric") ? <VehiclePeriodicEnergyForm vehicleId={vehicle.id} onSaved={saveElectricityPeriod} /> : null}
            <div className="vehicle-history-list">
              {energy?.entries.length ? energy.entries.map((entry) => editingEnergyId === entry.id ? entry.entryKind === "periodic" ? <VehiclePeriodicEnergyForm key={`period-${entry.id}`} vehicleId={vehicle.id} entry={entry} onSaved={saveElectricityPeriod} onCancel={() => setEditingEnergyId(null)} /> : <form className="vehicle-activity-form" key={`edit-${entry.id}`} onSubmit={(event) => void saveEnergyEdit(event)}>
                <h3>Edit fuel or charge</h3>
                <small>Leave quantity or cost empty when unknown. Enter 0 CHF for known free energy.</small>
                <div className="form-grid">
                  <label><span>Date</span><input required type="date" value={energyEditForm.occurred_on} onChange={(event) => setEnergyEditForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
                  <label><span>Energy</span><select value={energyEditForm.energy_type} onChange={(event) => { const type = event.target.value as VehicleEnergyEntryType; setEnergyEditForm((current) => ({ ...current, energy_type: type, unit: unitForEnergy(type) })); }}><option value="petrol">Petrol</option><option value="diesel">Diesel</option><option value="electric">Electricity</option><option value="lpg">LPG</option><option value="cng">CNG</option><option value="hydrogen">Hydrogen</option><option value="other">Other</option></select></label>
                  <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" required={energyRelevant} value={energyEditForm.odometer_km} onChange={(event) => setEnergyEditForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label>
                  <label><span>Quantity ({energyEditForm.unit})</span><input type="number" min="0.001" step="0.001" value={energyEditForm.quantity} onChange={(event) => setEnergyEditForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
                  <label><span>Total cost (CHF)</span><input type="number" min="0" step="0.01" value={energyEditForm.total_cost} onChange={(event) => setEnergyEditForm((current) => ({ ...current, total_cost: event.target.value }))} /></label>
                  <label className="vehicle-checkbox"><input type="checkbox" checked={energyEditForm.is_full} onChange={(event) => setEnergyEditForm((current) => ({ ...current, is_full: event.target.checked }))} /><span>Full tank / full charge</span></label>
                </div>
                <label><span>Notes</span><input value={energyEditForm.notes} onChange={(event) => setEnergyEditForm((current) => ({ ...current, notes: event.target.value }))} /></label>
                <div className="vehicle-actions"><button className="button button-primary" disabled={pending}>Save energy entry</button><button className="action-chip" type="button" onClick={() => setEditingEnergyId(null)}>Cancel</button></div>
              </form> : <article className="vehicle-history-entry" key={entry.id}><div><strong>{entry.entryKind === "periodic" ? "Electricity period · " : ""}{entry.quantity == null ? "Quantity unknown" : `${entry.quantity.toLocaleString("en-CH")} ${entry.unit}`} · {entry.totalCostRappen == null ? "Cost unknown" : CHF.format(entry.totalCostRappen / 100)}</strong><span>{entry.entryKind === "periodic" ? `${entry.periodStart} – ${entry.periodEnd} · No mileage or consumption calculation` : `${entry.occurredOn}${entry.odometerKm == null ? "" : ` · ${entry.odometerKm.toLocaleString("en-CH")} km`}`}</span>{entry.consumptionPer100Km != null ? <p>{entry.consumptionPer100Km.toLocaleString("en-CH")} {entry.unit}/100 km</p> : null}{entry.notes ? <p>{entry.notes}</p> : null}</div><div className="vehicle-actions"><button className="action-chip" type="button" disabled={pending} onClick={() => startEnergyEdit(entry)}>Edit</button><button className="action-chip" type="button" disabled={pending} onClick={() => void removeEnergy(entry.id)}>Delete</button></div></article>) : <p className="vehicle-empty-copy">No energy entries yet.</p>}
            </div>
          </section>
        </div>
      )}
      {!loading ? <VehicleEventsPanel key={eventRefreshToken} vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleTechnicalPanel vehicle={vehicle} /> : null}
      {!loading ? <VehicleTiresPanel vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleDocumentsPanel vehicle={vehicle} onCostsChanged={() => void loadCosts()} /> : null}
      {!loading ? <VehicleOcrPanel vehicle={vehicle} onConfirmed={() => { setEventRefreshToken((current) => current + 1); void loadCosts(); }} /> : null}
      {!loading && vehicle.ownershipType === "leased" ? <VehicleLeasePanel vehicle={vehicle} onCostsChanged={() => {
        void Promise.all([loadCosts(), refreshMileageAndAnalysis(true)]).catch((error) => setNotice(errorMessage(error)));
      }} /> : null}
    </section>
  );
}
