"use client";

import React, { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { requestJson, type ModuleApiClient } from "@/lib/client/api-client";
import { VehicleApiProvider, useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleEnergyType, VehicleFleetSummary, VehicleType } from "@/lib/types";
import { VehicleActivityPanel } from "@/components/modules/vehicles/vehicle-activity-panel";
import { EditorDrawer } from "@/components/ui/editor-drawer";

const VEHICLE_TYPES: Array<{ value: VehicleType; label: string }> = [
  { value: "car", label: "Car" },
  { value: "motorcycle", label: "Motorcycle" },
  { value: "bicycle", label: "Bicycle" },
  { value: "motorhome", label: "Motorhome" },
  { value: "expedition_vehicle", label: "Expedition vehicle" },
  { value: "caravan", label: "Caravan" },
  { value: "trailer", label: "Trailer" }
];

const ENERGY_TYPES: Array<{ value: VehicleEnergyType; label: string }> = [
  { value: "none", label: "Not applicable" },
  { value: "petrol", label: "Petrol" },
  { value: "diesel", label: "Diesel" },
  { value: "electric", label: "Electric" },
  { value: "hybrid", label: "Hybrid" },
  { value: "plug_in_hybrid", label: "Plug-in hybrid" },
  { value: "lpg", label: "LPG" },
  { value: "cng", label: "CNG" },
  { value: "hydrogen", label: "Hydrogen" },
  { value: "human", label: "Human powered" },
  { value: "other", label: "Other" }
];

type VehicleForm = {
  name: string;
  vehicle_type: VehicleType;
  manufacturer: string;
  model: string;
  variant: string;
  model_year: string;
  vin: string;
  registration_number: string;
  ownership_type: "owned" | "leased";
  acquisition_date: string;
  acquisition_odometer_km: string;
  acquisition_cost: string;
  energy_type: VehicleEnergyType;
  notes: string;
};

const EMPTY_FORM: VehicleForm = {
  name: "",
  vehicle_type: "car",
  manufacturer: "",
  model: "",
  variant: "",
  model_year: "",
  vin: "",
  registration_number: "",
  ownership_type: "owned",
  acquisition_date: "",
  acquisition_odometer_km: "",
  acquisition_cost: "",
  energy_type: "petrol",
  notes: ""
};

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });

function labelForVehicleType(type: VehicleType): string {
  return VEHICLE_TYPES.find((entry) => entry.value === type)?.label || type;
}

function labelForEnergyType(type: VehicleEnergyType): string {
  return ENERGY_TYPES.find((entry) => entry.value === type)?.label || type;
}

function formFromVehicle(vehicle: Vehicle): VehicleForm {
  return {
    name: vehicle.name,
    vehicle_type: vehicle.vehicleType,
    manufacturer: vehicle.manufacturer,
    model: vehicle.model,
    variant: vehicle.variant,
    model_year: vehicle.modelYear == null ? "" : String(vehicle.modelYear),
    vin: vehicle.vin,
    registration_number: vehicle.registrationNumber,
    ownership_type: vehicle.ownershipType,
    acquisition_date: vehicle.acquisitionDate || "",
    acquisition_odometer_km:
      vehicle.acquisitionOdometerKm == null ? "" : String(vehicle.acquisitionOdometerKm),
    acquisition_cost:
      vehicle.acquisitionCostRappen === 0
        ? ""
        : (vehicle.acquisitionCostRappen / 100).toFixed(2),
    energy_type: vehicle.energyType,
    notes: vehicle.notes
  };
}

function messageFor(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function VehiclesApp({ apiClient = requestJson }: { apiClient?: ModuleApiClient }) {
  return <VehicleApiProvider value={apiClient}><VehiclesContent /></VehicleApiProvider>;
}

function VehiclesContent() {
  const requestJson = useVehicleApi();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [fleetSummary, setFleetSummary] = useState<VehicleFleetSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<VehicleForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [mutationPending, setMutationPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeHistoryVehicleId, setActiveHistoryVehicleId] = useState<number | null>(null);
  const lifecycleControllerRef = useRef<AbortController | null>(null);

  const fleetEntries = useMemo(
    () => new Map(fleetSummary?.entries.map((entry) => [entry.vehicleId, entry]) || []),
    [fleetSummary]
  );

  async function loadVehicles(signal?: AbortSignal): Promise<void> {
    const [vehiclePayload, summaryPayload] = await Promise.all([
      requestJson<{ vehicles: Vehicle[] }>("/api/vehicles", { signal }),
      requestJson<{ summary: VehicleFleetSummary }>("/api/vehicles/summary", { signal })
    ]);
    if (!signal?.aborted) {
      setVehicles(vehiclePayload.vehicles);
      setFleetSummary(summaryPayload.summary);
    }
  }

  function startLoad(): void {
    lifecycleControllerRef.current?.abort();
    const controller = new AbortController();
    lifecycleControllerRef.current = controller;
    setLoading(true);
    setLoadError(null);
    void loadVehicles(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(messageFor(error, "Could not load vehicles."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }

  useEffect(() => {
    startLoad();
    return () => lifecycleControllerRef.current?.abort();
  }, []);

  function updateForm<K extends keyof VehicleForm>(field: K, value: VehicleForm[K]): void {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function openCreate(): void {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setEditorOpen(true);
    setNotice(null);
  }

  function openEdit(vehicle: Vehicle): void {
    setEditingId(vehicle.id);
    setForm(formFromVehicle(vehicle));
    setEditorOpen(true);
    setNotice(null);
  }

  function closeEditor(): void {
    if (mutationPending) return;
    setEditorOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function saveVehicle(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (mutationPending) return;

    setMutationPending(true);
    setNotice(null);
    const vehicleId = editingId;
    try {
      await requestJson(vehicleId ? `/api/vehicles/${vehicleId}` : "/api/vehicles", {
        method: vehicleId ? "PATCH" : "POST",
        body: JSON.stringify(form),
        signal: lifecycleControllerRef.current?.signal
      });
      await loadVehicles(lifecycleControllerRef.current?.signal);
      setEditorOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      setNotice(vehicleId ? "Vehicle updated." : "Vehicle added.");
    } catch (error) {
      setNotice(messageFor(error, "The vehicle could not be saved."));
    } finally {
      setMutationPending(false);
    }
  }

  async function removeVehicle(vehicle: Vehicle): Promise<void> {
    if (mutationPending || !window.confirm(`Delete "${vehicle.name}" and its vehicle record?`)) {
      return;
    }
    setMutationPending(true);
    setNotice(null);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}`, {
        method: "DELETE",
        signal: lifecycleControllerRef.current?.signal
      });
      await loadVehicles(lifecycleControllerRef.current?.signal);
      if (activeHistoryVehicleId === vehicle.id) setActiveHistoryVehicleId(null);
      setNotice("Vehicle deleted.");
    } catch (error) {
      setNotice(messageFor(error, "The vehicle could not be deleted."));
    } finally {
      setMutationPending(false);
    }
  }

  return (
    <section className="module-view vehicles-workspace" data-module="vehicles">
      <section className="vehicles-hero">
        <div>
          <p className="panel-kicker">Private fleet</p>
          <h1>Vehicles</h1>
          <p>Keep the identity, ownership, and acquisition details of every vehicle in one place.</p>
        </div>
        <button className="button button-primary" type="button" onClick={openCreate}>
          Add vehicle
        </button>
      </section>

      <section className="stats-grid" aria-label="Fleet summary">
        <article className="stat-card stat-card-calm">
          <span>Fleet size</span>
          <strong>{fleetSummary?.vehicleCount ?? vehicles.length}</strong>
          <p>registered vehicles</p>
        </article>
        <article className="stat-card">
          <span>{fleetSummary?.unknownEnergyCostCount ? "Recorded fleet costs" : "Total fleet costs"}</span>
          <strong className="vehicles-money-stat">{CHF.format((fleetSummary?.totalCostRappen || 0) / 100)}</strong>
          <p>{fleetSummary?.unknownEnergyCostCount ? `${fleetSummary.unknownEnergyCostCount} energy entries have unknown costs; known amounts only` : "all recorded cost sources"}</p>
        </article>
        <article className="stat-card">
          <span>Tracked distance</span>
          <strong className="vehicles-money-stat">{(fleetSummary?.totalTrackedDistanceKm || 0).toLocaleString("en-CH")} km</strong>
          <p>combined distance since each baseline</p>
        </article>
        <article className="stat-card">
          <span>Fleet cost per kilometre</span>
          <strong className="vehicles-money-stat">{fleetSummary?.costPerKmRappen == null ? "—" : CHF.format(fleetSummary.costPerKmRappen / 100)}</strong>
          <p>{fleetSummary?.unknownEnergyCostCount ? "unavailable while energy costs are unknown" : "total costs divided by tracked distance"}</p>
        </article>
        <article className={fleetSummary?.attentionCount ? "stat-card stat-card-warning" : "stat-card"}>
          <span>Attention required</span>
          <strong>{fleetSummary?.attentionCount || 0}</strong>
          <p>{fleetSummary?.attentionCount ? "service, tire, vignette or lease notices" : "no due notices"}</p>
        </article>
      </section>

      {notice && !editorOpen ? <p className="vehicles-notice" role="status">{notice}</p> : null}

      {loading ? (
        <article className="empty-state" aria-live="polite">
          <strong>Loading vehicles...</strong>
        </article>
      ) : loadError ? (
        <article className="empty-state" role="alert">
          <strong>Vehicles could not be loaded.</strong>
          <p>{loadError}</p>
          <button className="button button-secondary" type="button" onClick={startLoad}>Retry</button>
        </article>
      ) : vehicles.length === 0 ? (
        <article className="empty-state">
          <strong>No vehicles yet.</strong>
          <p>Add the first vehicle to start building your private fleet record.</p>
        </article>
      ) : (
        <section className="vehicles-grid" aria-label="Vehicle records">
          {vehicles.map((vehicle) => (
            <article className="vehicle-card" key={vehicle.id}>
              <div className="vehicle-card-heading">
                <div>
                  <span className="module-label">{labelForVehicleType(vehicle.vehicleType)}</span>
                  <h2>{vehicle.name}</h2>
                  <p>{[vehicle.manufacturer, vehicle.model, vehicle.variant].filter(Boolean).join(" ") || "Technical identity not completed"}</p>
                </div>
                <span className="panel-badge">{vehicle.ownershipType === "leased" ? "Leased" : "Owned"}</span>
              </div>
              <div className="vehicle-meta">
                {vehicle.modelYear ? <span>{vehicle.modelYear}</span> : null}
                <span>{labelForEnergyType(vehicle.energyType)}</span>
                {vehicle.registrationNumber ? <span>{vehicle.registrationNumber}</span> : null}
                {vehicle.acquisitionOdometerKm != null ? <span>{vehicle.acquisitionOdometerKm.toLocaleString("en-CH")} km at acquisition</span> : null}
              </div>
              {(() => {
                const fleetEntry = fleetEntries.get(vehicle.id);
                return <>
                  <div className="vehicle-cost-grid">
                    <div><span>{fleetEntry?.unknownEnergyCostCount ? "Recorded costs" : "Total costs"}</span><strong>{CHF.format((fleetEntry?.totalCostRappen ?? vehicle.acquisitionCostRappen) / 100)}</strong></div>
                    <div><span>Tracked distance</span><strong>{(fleetEntry?.trackedDistanceKm || 0).toLocaleString("en-CH")} km</strong></div>
                    <div><span>Cost / km</span><strong>{fleetEntry?.costPerKmRappen == null ? "—" : CHF.format(fleetEntry.costPerKmRappen / 100)}</strong></div>
                  </div>
                  {fleetEntry?.attentionCount ? <div className="vehicle-meta" aria-label={`${vehicle.name} notices`}>
                    {fleetEntry.serviceDue ? <span>Service due</span> : null}
                    {fleetEntry.tireWarningCount ? <span>{fleetEntry.tireWarningCount} tire warning{fleetEntry.tireWarningCount === 1 ? "" : "s"}</span> : null}
                    {fleetEntry.vignetteReminderCount ? <span>{fleetEntry.vignetteReminderCount} vignette reminder{fleetEntry.vignetteReminderCount === 1 ? "" : "s"}</span> : null}
                    {fleetEntry.leaseWarning ? <span>Lease allowance warning</span> : null}
                  </div> : null}
                </>;
              })()}
              {vehicle.notes ? <p className="vehicle-notes">{vehicle.notes}</p> : null}
              <div className="vehicle-actions">
                <button className="button button-secondary" type="button" onClick={() => setActiveHistoryVehicleId(vehicle.id)}>Open history</button>
                <button className="button button-outline" type="button" onClick={() => openEdit(vehicle)}>Edit</button>
                <button className="action-chip" type="button" disabled={mutationPending} onClick={() => void removeVehicle(vehicle)}>Delete</button>
              </div>
            </article>
          ))}
        </section>
      )}

      {activeHistoryVehicleId != null ? (() => {
        const activeVehicle = vehicles.find((vehicle) => vehicle.id === activeHistoryVehicleId);
        return activeVehicle ? <VehicleActivityPanel vehicle={activeVehicle} onClose={() => {
          setActiveHistoryVehicleId(null);
          void loadVehicles(lifecycleControllerRef.current?.signal).catch((error) =>
            setNotice(messageFor(error, "Fleet summary could not be refreshed."))
          );
        }} /> : null;
      })() : null}

      {editorOpen ? (
          <EditorDrawer open={editorOpen} label={editingId ? "Edit vehicle" : "Add vehicle"} onClose={closeEditor}>
            <div className="drawer-header">
              <div><p className="panel-kicker">Fleet record</p><h2>{editingId ? "Edit vehicle" : "Add vehicle"}</h2></div>
              <button className="action-chip" type="button" onClick={closeEditor}>Close</button>
            </div>
            <form className="vehicle-form" onSubmit={(event) => void saveVehicle(event)}>
              <p className="form-hint">Name is required. You can complete the other details later.</p>
              <label><span>Name</span><input required maxLength={120} value={form.name} onChange={(event) => updateForm("name", event.target.value)} placeholder="Family car" /></label>
              <label><span>Vehicle type</span><select value={form.vehicle_type} onChange={(event) => updateForm("vehicle_type", event.target.value as VehicleType)}>{VEHICLE_TYPES.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}</select></label>
              <details className="form-details" open={editingId !== null}>
              <summary>Identity details <span>Optional</span></summary>
              <div className="form-grid">
                <label><span>Manufacturer</span><input value={form.manufacturer} onChange={(event) => updateForm("manufacturer", event.target.value)} /></label>
                <label><span>Model</span><input value={form.model} onChange={(event) => updateForm("model", event.target.value)} /></label>
                <label><span>Variant</span><input value={form.variant} onChange={(event) => updateForm("variant", event.target.value)} /></label>
                <label><span>Model year</span><input type="number" min="1886" max={new Date().getFullYear() + 2} value={form.model_year} onChange={(event) => updateForm("model_year", event.target.value)} /></label>
              </div>
              <label><span>VIN or frame number</span><input maxLength={80} value={form.vin} onChange={(event) => updateForm("vin", event.target.value)} /></label>
              <label><span>Registration number</span><input maxLength={40} value={form.registration_number} onChange={(event) => updateForm("registration_number", event.target.value)} /></label>
              </details>
              <fieldset className="form-fieldset"><legend>Ownership and energy</legend>
              <div className="form-grid">
                <label><span>Ownership</span><select value={form.ownership_type} onChange={(event) => updateForm("ownership_type", event.target.value as "owned" | "leased")}><option value="owned">Owned</option><option value="leased">Leased</option></select></label>
                <label><span>Energy type</span><select value={form.energy_type} onChange={(event) => updateForm("energy_type", event.target.value as VehicleEnergyType)}>{ENERGY_TYPES.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}</select></label>
              </div>
              </fieldset>
              <details className="form-details" open={editingId !== null}>
              <summary>Acquisition details <span>Optional</span></summary>
              <div className="form-grid">
                <label><span>Acquisition date</span><input type="date" value={form.acquisition_date} onChange={(event) => updateForm("acquisition_date", event.target.value)} /></label>
                <label><span>Odometer at acquisition (km)</span><input type="number" min="0" step="1" value={form.acquisition_odometer_km} onChange={(event) => updateForm("acquisition_odometer_km", event.target.value)} /></label>
              </div>
              <label><span>Acquisition cost (CHF)</span><input type="number" min="0" step="0.01" value={form.acquisition_cost} onChange={(event) => updateForm("acquisition_cost", event.target.value)} /></label>
              </details>
              <label><span>Notes (optional)</span><textarea rows={2} maxLength={2000} value={form.notes} onChange={(event) => updateForm("notes", event.target.value)} /></label>
              {notice ? <p role="status">{notice}</p> : null}
              <div className="drawer-actions">
              <button className="button button-outline" type="button" disabled={mutationPending} onClick={closeEditor}>Cancel</button>
              <button className="button button-primary" type="submit" disabled={mutationPending}>{mutationPending ? "Saving..." : editingId ? "Save changes" : "Add vehicle"}</button>
              </div>
            </form>
          </EditorDrawer>
      ) : null}
    </section>
  );
}
