"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleTireSet, VehicleTireSummary, VehicleTireType } from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
const today = () => new Date().toISOString().slice(0, 10);

function emptyTireForm() {
  return {
    name: "",
    tire_type: "summer" as VehicleTireType,
    manufacturer: "",
    model: "",
    dimension: "",
    manufactured_on: "",
    expected_distance_km: "",
    purchase_cost: "",
    storage_location: "",
    notes: ""
  };
}

type VehicleTiresPanelProps = {
  vehicle: Vehicle;
  onCostsChanged: () => void;
};

export function VehicleTiresPanel({ vehicle, onCostsChanged }: VehicleTiresPanelProps) {
  const requestJson = useVehicleApi();
  const [summary, setSummary] = useState<VehicleTireSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [operation, setOperation] = useState({ date: today(), odometer: "" });
  const [form, setForm] = useState(emptyTireForm);

  async function load() {
    const response = await requestJson<{ tires: VehicleTireSummary }>(`/api/vehicles/${vehicle.id}/tires`);
    setSummary(response.tires);
  }

  useEffect(() => {
    void load().catch((error) => {
      setNotice(error instanceof Error ? error.message : "Tire history failed.");
    });
  }, [vehicle.id]);

  async function add(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      const path = editingId == null ? `/api/vehicles/${vehicle.id}/tires` : `/api/vehicles/${vehicle.id}/tires/${editingId}`;
      const response = await requestJson<{ tires: VehicleTireSummary }>(path, {
        method: editingId == null ? "POST" : "PUT",
        body: JSON.stringify(form)
      });
      setSummary(response.tires);
      setForm(emptyTireForm());
      setEditingId(null);
      onCostsChanged();
      setNotice(editingId == null ? "Tire set added." : "Tire set updated.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Tire set failed.");
    } finally {
      setPending(false);
    }
  }

  function edit(set: VehicleTireSet): void {
    setEditingId(set.id);
    setForm({
      name: set.name,
      tire_type: set.tireType,
      manufacturer: set.manufacturer,
      model: set.model,
      dimension: set.dimension,
      manufactured_on: set.manufacturedOn || "",
      expected_distance_km: set.expectedDistanceKm?.toString() || "",
      purchase_cost: (set.purchaseCostRappen / 100).toFixed(2),
      storage_location: set.storageLocation,
      notes: set.notes
    });
  }

  async function changeMounting(tireSetId: number, mounted: boolean) {
    setPending(true);
    try {
      const path = mounted ? "remove" : "mount";
      const body = mounted
        ? { removed_on: operation.date, odometer_km: operation.odometer }
        : { mounted_on: operation.date, odometer_km: operation.odometer };
      const response = await requestJson<{ tires: VehicleTireSummary }>(
        `/api/vehicles/${vehicle.id}/tires/${tireSetId}/${path}`,
        { method: "POST", body: JSON.stringify(body) }
      );
      setSummary(response.tires);
      setNotice(mounted ? "Tire set removed." : "Tire set mounted.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Tire operation failed.");
    } finally {
      setPending(false);
    }
  }

  async function remove(tireSetId: number) {
    if (!window.confirm("Delete this tire set and its mounting history?")) return;
    setPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/tires/${tireSetId}`, { method: "DELETE" });
      await load();
      onCostsChanged();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Tire set could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="vehicle-activity-section vehicle-events-section vehicle-section-accent vehicle-section-accent--tires" aria-label="Tire management">
      <div className="vehicle-activity-summary">
        <div><span>Tire costs</span><strong>{CHF.format((summary?.totalCostRappen || 0) / 100)}</strong></div>
        <div><span>Tire sets</span><strong>{summary?.sets.length || 0}</strong></div>
      </div>

      {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}

      <form className="vehicle-activity-form" onSubmit={(event) => void add(event)}>
        <h3>{editingId == null ? "Add tire set" : "Edit tire set"}</h3>
        <div className="form-grid">
          <label><span>Name</span><input required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></label>
          <label>
            <span>Type</span>
            <select value={form.tire_type} onChange={(event) => setForm((current) => ({ ...current, tire_type: event.target.value as VehicleTireType }))}>
              <option value="summer">Summer</option>
              <option value="winter">Winter</option>
              <option value="all_season">All season</option>
              <option value="offroad">Offroad</option>
            </select>
          </label>
          <label><span>Manufacturer</span><input value={form.manufacturer} onChange={(event) => setForm((current) => ({ ...current, manufacturer: event.target.value }))} /></label>
          <label><span>Model</span><input value={form.model} onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))} /></label>
          <label><span>Dimension</span><input value={form.dimension} onChange={(event) => setForm((current) => ({ ...current, dimension: event.target.value }))} /></label>
          <label><span>Manufactured on</span><input type="date" value={form.manufactured_on} onChange={(event) => setForm((current) => ({ ...current, manufactured_on: event.target.value }))} /></label>
          <label><span>Expected distance (km)</span><input type="number" min="0" step="0.001" value={form.expected_distance_km} onChange={(event) => setForm((current) => ({ ...current, expected_distance_km: event.target.value }))} /></label>
          <label><span>Purchase cost (CHF)</span><input type="number" min="0" step="0.01" value={form.purchase_cost} onChange={(event) => setForm((current) => ({ ...current, purchase_cost: event.target.value }))} /></label>
          <label><span>Storage location</span><input value={form.storage_location} onChange={(event) => setForm((current) => ({ ...current, storage_location: event.target.value }))} /></label>
        </div>
        <label><span>Notes</span><input value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
        <div className="vehicle-actions">
          <button className="button button-primary" disabled={pending}>{editingId == null ? "Add tire set" : "Save tire set"}</button>
          {editingId != null ? <button className="action-chip" type="button" onClick={() => { setEditingId(null); setForm(emptyTireForm()); }}>Cancel edit</button> : null}
        </div>
      </form>

      <div className="vehicle-activity-form">
        <h3>Mounting values</h3>
        <div className="form-grid">
          <label><span>Date</span><input type="date" value={operation.date} onChange={(event) => setOperation((current) => ({ ...current, date: event.target.value }))} /></label>
          <label><span>Odometer reading (km)</span><input required type="number" min="0" step="0.001" value={operation.odometer} onChange={(event) => setOperation((current) => ({ ...current, odometer: event.target.value }))} /></label>
        </div>
      </div>

      <div className="vehicle-history-list">
        {summary?.sets.length ? summary.sets.map((set) => (
          <article className="vehicle-history-entry" key={set.id}>
            <div>
              <strong>{set.name} · {set.tireType.replace("_", " ")}</strong>
              <span>{set.manufacturer} {set.model} {set.dimension} · {set.mountedDistanceKm.toLocaleString("en-CH")} km · {set.isMounted ? "Mounted" : set.storageLocation || "Stored"}</span>
              {set.distanceWarning || set.ageWarning ? (
                <p>Warning: {set.distanceWarning ? "expected mileage reached " : ""}{set.ageWarning ? "tire age is 6+ years" : ""}</p>
              ) : null}
              <small>{CHF.format(set.purchaseCostRappen / 100)} · {set.mounts.length} mounting interval(s)</small>
            </div>
            <div className="vehicle-actions">
              <button className="action-chip" type="button" disabled={pending} onClick={() => edit(set)}>Edit</button>
              <button className="button button-secondary" type="button" disabled={pending || !operation.odometer} onClick={() => void changeMounting(set.id, set.isMounted)}>
                {set.isMounted ? "Remove" : "Mount"}
              </button>
              <button className="action-chip" type="button" disabled={pending || set.isMounted} onClick={() => void remove(set.id)}>Delete</button>
            </div>
          </article>
        )) : <p className="vehicle-empty-copy">No tire sets yet.</p>}
      </div>
    </section>
  );
}
