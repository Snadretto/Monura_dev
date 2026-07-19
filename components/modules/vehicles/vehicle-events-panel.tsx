"use client";
import React, { useEffect, useState, type FormEvent } from "react";
import { requestJson } from "@/lib/client/api-client";
import type { Vehicle, VehicleCleaningScope, VehicleEventSummary, VehicleEventType, VehicleModificationStatus } from "@/lib/types";
const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
const today = () => new Date().toISOString().slice(0, 10);

export function VehicleEventsPanel({ vehicle, onCostsChanged }: { vehicle: Vehicle; onCostsChanged: () => void }) {
  const [summary, setSummary] = useState<VehicleEventSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ event_type: "service" as VehicleEventType, occurred_on: today(), odometer_km: "", provider: "", description: "", modification_status: "active" as VehicleModificationStatus, cleaning_scope: "both" as VehicleCleaningScope, item_description: "", item_cost: "" });
  async function load() { setSummary((await requestJson<{ events: VehicleEventSummary }>(`/api/vehicles/${vehicle.id}/events`)).events); }
  useEffect(() => { void load().catch((error) => setNotice(error instanceof Error ? error.message : "Event history failed.")); }, [vehicle.id]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setNotice(null);
    try {
      const body = {
        event_type: form.event_type, occurred_on: form.occurred_on, odometer_km: form.odometer_km,
        provider: form.provider, description: form.description,
        ...(form.event_type === "modification" ? { modification_status: form.modification_status } : {}),
        ...(form.event_type === "cleaning" ? { cleaning_scope: form.cleaning_scope } : {}),
        items: form.item_description ? [{ description: form.item_description, cost: form.item_cost || "0" }] : []
      };
      setSummary((await requestJson<{ events: VehicleEventSummary }>(`/api/vehicles/${vehicle.id}/events`, { method: "POST", body: JSON.stringify(body) })).events);
      onCostsChanged();
      setForm((current) => ({ ...current, provider: "", description: "", item_description: "", item_cost: "" }));
      setNotice("Vehicle event added.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Event could not be added."); }
    finally { setPending(false); }
  }
  async function remove(id: number) {
    if (!window.confirm("Delete this vehicle event?")) return;
    setPending(true); try { await requestJson(`/api/vehicles/${vehicle.id}/events/${id}`, { method: "DELETE" }); await load(); onCostsChanged(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Event could not be deleted."); } finally { setPending(false); }
  }
  return <section className="vehicle-activity-section vehicle-events-section" aria-label="Service and vehicle events">
    <div className="vehicle-activity-summary"><div><span>Service and event costs</span><strong>{CHF.format((summary?.totalCostRappen || 0) / 100)}</strong></div><div><span>Recorded events</span><strong>{summary?.entries.length || 0}</strong></div></div>
    {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
    <form className="vehicle-activity-form" onSubmit={(event) => void submit(event)}>
      <h3>Add service or vehicle event</h3>
      <div className="form-grid">
        <label><span>Type</span><select value={form.event_type} onChange={(e) => setForm((v) => ({ ...v, event_type: e.target.value as VehicleEventType }))}><option value="service">Service</option><option value="repair">Repair</option><option value="cleaning">Cleaning</option><option value="modification">Modification</option><option value="insurance">Insurance</option></select></label>
        <label><span>Date</span><input required type="date" value={form.occurred_on} onChange={(e) => setForm((v) => ({ ...v, occurred_on: e.target.value }))}/></label>
        <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" value={form.odometer_km} onChange={(e) => setForm((v) => ({ ...v, odometer_km: e.target.value }))}/></label>
        <label><span>Provider</span><input value={form.provider} onChange={(e) => setForm((v) => ({ ...v, provider: e.target.value }))}/></label>
        {form.event_type === "cleaning" ? <label><span>Cleaning scope</span><select value={form.cleaning_scope} onChange={(e) => setForm((v) => ({ ...v, cleaning_scope: e.target.value as VehicleCleaningScope }))}><option value="interior">Interior</option><option value="exterior">Exterior</option><option value="both">Interior and exterior</option></select></label> : null}
        {form.event_type === "modification" ? <label><span>Modification status</span><select value={form.modification_status} onChange={(e) => setForm((v) => ({ ...v, modification_status: e.target.value as VehicleModificationStatus }))}><option value="active">Active</option><option value="replaced">Replaced</option><option value="reverted">Reverted</option></select></label> : null}
      </div>
      <label><span>Description</span><input required value={form.description} onChange={(e) => setForm((v) => ({ ...v, description: e.target.value }))}/></label>
      <div className="form-grid"><label><span>Cost item</span><input placeholder={form.event_type === "insurance" ? "Insurance premium" : "Labour, part, cleaning..."} value={form.item_description} onChange={(e) => setForm((v) => ({ ...v, item_description: e.target.value }))}/></label><label><span>Cost (CHF)</span><input type="number" min="0" step="0.01" value={form.item_cost} onChange={(e) => setForm((v) => ({ ...v, item_cost: e.target.value }))}/></label></div>
      <button className="button button-primary" disabled={pending}>Add event</button>
    </form>
    <div className="vehicle-history-list">{summary?.entries.length ? summary.entries.map((entry) => <article className="vehicle-history-entry" key={entry.id}><div><strong>{entry.eventType[0]!.toUpperCase() + entry.eventType.slice(1)} · {CHF.format(entry.totalCostRappen / 100)}</strong><span>{entry.occurredOn}{entry.odometerKm == null ? "" : ` · ${entry.odometerKm.toLocaleString("en-CH")} km`}{entry.provider ? ` · ${entry.provider}` : ""}</span><p>{entry.description}</p>{entry.items.map((item) => <small key={item.id}>{item.description}: {CHF.format(item.costRappen / 100)}</small>)}</div><button className="action-chip" type="button" disabled={pending} onClick={() => void remove(entry.id)}>Delete</button></article>) : <p className="vehicle-empty-copy">No service or vehicle events yet.</p>}</div>
  </section>;
}
