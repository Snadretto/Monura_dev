"use client";

import React, { useState, type FormEvent } from "react";
import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type { VehicleEnergyEntry, VehicleEnergySummary } from "@/lib/types";

type PeriodPreset = "month" | "half_year" | "year" | "custom";

export function electricityPeriodDates(reference: string, preset: Exclude<PeriodPreset, "custom">) {
  const start = new Date(`${reference.slice(0, 7)}-01T00:00:00Z`);
  const months = preset === "year" ? 12 : preset === "half_year" ? 6 : 1;
  if (months === 12) start.setUTCMonth(0);
  if (months === 6) start.setUTCMonth(start.getUTCMonth() < 6 ? 0 : 6);
  const end = new Date(start);
  end.setUTCMonth(start.getUTCMonth() + months);
  end.setUTCDate(0);
  return { period_start: start.toISOString().slice(0, 10), period_end: end.toISOString().slice(0, 10) };
}

type Props = {
  vehicleId: number;
  entry?: VehicleEnergyEntry;
  onSaved: (energy: VehicleEnergySummary) => Promise<void>;
  onCancel?: () => void;
};

export function VehiclePeriodicEnergyForm({ vehicleId, entry, onSaved, onCancel }: Props) {
  const requestJson = useVehicleApi();
  const [preset, setPreset] = useState<PeriodPreset>(entry ? "custom" : "month");
  const [form, setForm] = useState(() => ({
    ...(entry
      ? { period_start: entry.periodStart!, period_end: entry.periodEnd! }
      : electricityPeriodDates(new Date().toISOString().slice(0, 10), "month")),
    quantity: entry?.quantity?.toString() ?? "",
    total_cost: entry?.totalCostRappen == null ? "" : (entry.totalCostRappen / 100).toFixed(2),
    notes: entry?.notes ?? ""
  }));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setError(null);
    if (form.period_start > form.period_end) {
      setError("Period start must not be after period end.");
      return;
    }
    setPending(true);
    try {
      const path = `/api/vehicles/${vehicleId}/energy${entry ? `/${entry.id}` : ""}`;
      const response = await requestJson<{ energy: VehicleEnergySummary }>(path, {
        method: entry ? "PUT" : "POST",
        body: JSON.stringify({ entry_kind: "periodic", ...form })
      });
      await onSaved(response.energy);
      if (!entry) setForm((current) => ({ ...current, quantity: "", total_cost: "", notes: "" }));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Electricity period could not be saved.");
    } finally { setPending(false); }
  }

  return <form className="vehicle-activity-form" aria-label={entry ? "Edit electricity period" : "Add electricity period"} onSubmit={(event) => void save(event)}>
    <h3>{entry ? "Edit electricity period" : "Add electricity period"}</h3>
    <p>Enter only the charging electricity allocated to this vehicle, not the whole household bill. No odometer or individual charging log is required.</p>
    <p>Periods cannot overlap other electricity totals or individual charging entries for this vehicle. Correct overlapping entries first; nothing is replaced automatically. Fuel entries can coexist.</p>
    <small>Leave quantity or cost empty when unknown. Enter 0 CHF for known free electricity.</small>
    {error ? <p className="vehicles-notice" role="alert">{error}</p> : null}
    <div className="form-grid">
      <label><span>Period preset</span><select value={preset} onChange={(event) => {
        const next = event.target.value as PeriodPreset;
        setPreset(next);
        if (next !== "custom") setForm((current) => ({ ...current, ...electricityPeriodDates(current.period_start || new Date().toISOString().slice(0, 10), next) }));
      }}><option value="month">Month</option><option value="half_year">Half-year</option><option value="year">Year</option><option value="custom">Custom dates</option></select></label>
      <label><span>Period start</span><input required type="date" value={form.period_start} onChange={(event) => { setPreset("custom"); setForm((current) => ({ ...current, period_start: event.target.value })); }} /></label>
      <label><span>Period end</span><input required type="date" value={form.period_end} onChange={(event) => { setPreset("custom"); setForm((current) => ({ ...current, period_end: event.target.value })); }} /></label>
      <label><span>Vehicle electricity (kWh)</span><input type="number" min="0.001" step="0.001" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
      <label><span>Period cost (CHF)</span><input type="number" min="0" step="0.01" value={form.total_cost} onChange={(event) => setForm((current) => ({ ...current, total_cost: event.target.value }))} /></label>
    </div>
    <label><span>Period notes</span><input value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
    <small>Both dates are inclusive. Free charging does not need to be logged separately. These cost-oriented totals may omit energy and are not used to calculate electricity consumption per 100 km.</small>
    <div className="vehicle-actions">
      <button className="button button-primary" disabled={pending}>{entry ? "Save electricity period" : "Add electricity period"}</button>
      {onCancel ? <button className="action-chip" type="button" disabled={pending} onClick={onCancel}>Cancel</button> : null}
    </div>
  </form>;
}
