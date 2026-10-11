"use client";

import React, { useEffect, useId, useState, type FormEvent } from "react";
import { VehicleDocumentDownload, useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type {
  Vehicle, VehicleCleaningScope, VehicleDocumentsSummary, VehicleEvent, VehicleEventSummary,
  VehicleEventType, VehicleModificationStatus
} from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
const today = () => new Date().toISOString().slice(0, 10);
type CostItemForm = { description: string; cost: string };
const emptyCostItem = (): CostItemForm => ({ description: "", cost: "" });
const needsCostItemDescription = (item: CostItemForm): boolean =>
  item.cost.trim() !== "" && item.description.trim() === "";
const emptyForm = () => ({
  event_type: "service" as VehicleEventType, occurred_on: today(), odometer_km: "", provider: "",
  description: "", modification_status: "active" as VehicleModificationStatus,
  cleaning_scope: "both" as VehicleCleaningScope, document_id: "", next_due_on: "",
  next_due_odometer_km: "", items: [emptyCostItem()]
});

export function VehicleEventsPanel({ vehicle, onCostsChanged }: { vehicle: Vehicle; onCostsChanged: () => void }) {
  const requestJson = useVehicleApi();
  const [summary, setSummary] = useState<VehicleEventSummary | null>(null);
  const [documents, setDocuments] = useState<VehicleDocumentsSummary["documents"]>([]);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showCostItemErrors, setShowCostItemErrors] = useState(false);
  const costItemErrorId = useId();

  async function load(): Promise<void> {
    setSummary((await requestJson<{ events: VehicleEventSummary }>(`/api/vehicles/${vehicle.id}/events`)).events);
  }
  async function loadDocuments(): Promise<void> {
    const payload = await requestJson<{ documents: VehicleDocumentsSummary }>(`/api/vehicles/${vehicle.id}/documents`);
    setDocuments(payload.documents.documents);
  }
  useEffect(() => {
    void Promise.all([load(), loadDocuments()]).catch((error) =>
      setNotice(error instanceof Error ? error.message : "Event history failed."));
  }, [vehicle.id]);

  function updateCostItem(index: number, field: keyof CostItemForm, value: string): void {
    setForm((current) => ({ ...current, items: current.items.map((item, position) =>
      position === index ? { ...item, [field]: value } : item) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault(); if (pending) return;
    setNotice(null);
    const invalidItemIndex = form.items.findIndex(needsCostItemDescription);
    if (invalidItemIndex !== -1) {
      setShowCostItemErrors(true);
      event.currentTarget.querySelector<HTMLInputElement>(`[name="cost-item-${invalidItemIndex}"]`)?.focus();
      return;
    }
    setPending(true);
    try {
      const body = {
        event_type: form.event_type, occurred_on: form.occurred_on, odometer_km: form.odometer_km,
        provider: form.provider, description: form.description, document_id: form.document_id,
        ...(form.event_type === "modification" ? { modification_status: form.modification_status } : {}),
        ...(form.event_type === "cleaning" ? { cleaning_scope: form.cleaning_scope } : {}),
        ...(form.event_type === "service" ? { next_due_on: form.next_due_on, next_due_odometer_km: form.next_due_odometer_km } : {}),
        items: form.items
          .filter((item) => item.description.trim() !== "" || item.cost.trim() !== "")
          .map((item) => ({ description: item.description.trim(), cost: item.cost.trim() || "0" }))
      };
      const path = editingId == null ? `/api/vehicles/${vehicle.id}/events` : `/api/vehicles/${vehicle.id}/events/${editingId}`;
      setSummary((await requestJson<{ events: VehicleEventSummary }>(path, {
        method: editingId == null ? "POST" : "PUT", body: JSON.stringify(body)
      })).events);
      onCostsChanged(); setForm(emptyForm()); setEditingId(null); setShowCostItemErrors(false); setNotice(editingId == null ? "Vehicle event added." : "Vehicle event updated.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Event could not be saved."); }
    finally { setPending(false); }
  }

  function edit(entry: VehicleEvent): void {
    setEditingId(entry.id);
    setShowCostItemErrors(false);
    setForm({
      event_type: entry.eventType,
      occurred_on: entry.occurredOn,
      odometer_km: entry.odometerKm?.toString() || "",
      provider: entry.provider,
      description: entry.description,
      modification_status: entry.modificationStatus || "active",
      cleaning_scope: entry.cleaningScope || "both",
      document_id: entry.documentId?.toString() || "",
      next_due_on: entry.nextDueOn || "",
      next_due_odometer_km: entry.nextDueOdometerKm?.toString() || "",
      items: entry.items.length ? entry.items.map((item) => ({ description: item.description, cost: (item.costRappen / 100).toFixed(2) })) : [emptyCostItem()]
    });
  }

  async function remove(id: number): Promise<void> {
    if (pending || !window.confirm("Delete this vehicle event?")) return;
    setPending(true);
    try { await requestJson(`/api/vehicles/${vehicle.id}/events/${id}`, { method: "DELETE" }); await load(); onCostsChanged(); setNotice("Vehicle event deleted."); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Event could not be deleted."); }
    finally { setPending(false); }
  }

  return <section className="vehicle-activity-section vehicle-events-section vehicle-section-accent vehicle-section-accent--events" aria-label="Service and vehicle events">
    <div className="vehicle-activity-summary">
      <div><span>Service and event costs</span><strong>{CHF.format((summary?.totalCostRappen || 0) / 100)}</strong></div>
      <div><span>Recorded events</span><strong>{summary?.entries.length || 0}</strong></div>
      <div><span>Last service</span><strong>{summary?.latestService?.occurredOn || "—"}</strong></div>
      <div><span>Next service</span><strong>{summary?.latestService?.nextDueOn || (summary?.latestService?.nextDueOdometerKm != null ? `${summary.latestService.nextDueOdometerKm.toLocaleString("en-CH")} km` : "—")}</strong></div>
    </div>
    {summary?.serviceReminderDue ? <article className="empty-state"><strong>Service is due.</strong><p>The latest service interval has reached its date or odometer threshold.</p></article> : null}
    {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
    <form className="vehicle-activity-form" onSubmit={(event) => void submit(event)}>
      <h3>{editingId == null ? "Add service or vehicle event" : "Edit service or vehicle event"}</h3>
      <div className="form-grid">
        <label><span>Type</span><select value={form.event_type} onChange={(event) => setForm((current) => ({ ...current, event_type: event.target.value as VehicleEventType, next_due_on: "", next_due_odometer_km: "" }))}><option value="service">Service</option><option value="repair">Repair</option><option value="cleaning">Cleaning</option><option value="modification">Modification</option><option value="insurance">Insurance</option></select></label>
        <label><span>Date</span><input required type="date" value={form.occurred_on} onChange={(event) => setForm((current) => ({ ...current, occurred_on: event.target.value }))} /></label>
        <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" value={form.odometer_km} onChange={(event) => setForm((current) => ({ ...current, odometer_km: event.target.value }))} /></label>
        <label><span>Provider</span><input value={form.provider} onChange={(event) => setForm((current) => ({ ...current, provider: event.target.value }))} /></label>
        {form.event_type === "cleaning" ? <label><span>Cleaning scope</span><select value={form.cleaning_scope} onChange={(event) => setForm((current) => ({ ...current, cleaning_scope: event.target.value as VehicleCleaningScope }))}><option value="interior">Interior</option><option value="exterior">Exterior</option><option value="both">Interior and exterior</option></select></label> : null}
        {form.event_type === "modification" ? <label><span>Modification status</span><select value={form.modification_status} onChange={(event) => setForm((current) => ({ ...current, modification_status: event.target.value as VehicleModificationStatus }))}><option value="active">Active</option><option value="replaced">Replaced</option><option value="reverted">Reverted</option></select></label> : null}
        <label><span>Invoice or receipt</span><select value={form.document_id} onFocus={() => void loadDocuments().catch((error) => setNotice(error instanceof Error ? error.message : "Documents could not be refreshed."))} onChange={(event) => setForm((current) => ({ ...current, document_id: event.target.value }))}><option value="">No linked document</option>{documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label>
        {form.event_type === "service" ? <><label><span>Next service date</span><input type="date" value={form.next_due_on} onChange={(event) => setForm((current) => ({ ...current, next_due_on: event.target.value }))} /></label><label><span>Next service odometer (km)</span><input type="number" min="0" step="0.001" value={form.next_due_odometer_km} onChange={(event) => setForm((current) => ({ ...current, next_due_odometer_km: event.target.value }))} /></label></> : null}
      </div>
      <label><span>Description</span><input required value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></label>
      <div className="vehicle-history-list">
        {form.items.map((item, index) => {
          const invalid = showCostItemErrors && needsCostItemDescription(item);
          const errorId = `${costItemErrorId}-${index}`;
          return <div className="form-grid vehicle-cost-item-row" key={index}>
            <div>
              <label>
                <span>Cost item</span>
                <input
                  name={`cost-item-${index}`}
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? errorId : undefined}
                  placeholder={form.event_type === "insurance" ? "Insurance premium" : "Labour, part, cleaning..."}
                  value={item.description}
                  onChange={(event) => updateCostItem(index, "description", event.target.value)}
                />
              </label>
              {invalid ? <p className="vehicle-cost-item-error" id={errorId} role="alert">Cost item {index + 1}: Enter a description for the amount.</p> : null}
            </div>
            <label><span>Cost (CHF)</span><input type="number" min="0" step="0.01" value={item.cost} onChange={(event) => updateCostItem(index, "cost", event.target.value)} /></label>
            {form.items.length > 1 ? <button className="action-chip" type="button" data-household-edit onClick={() => setForm((current) => ({ ...current, items: current.items.filter((_, position) => position !== index) }))}>Remove cost item</button> : null}
          </div>;
        })}
      </div>
      <button className="button button-secondary" type="button" data-household-edit onClick={() => setForm((current) => ({ ...current, items: [...current.items, emptyCostItem()] }))}>Add cost item</button>
      <div className="vehicle-actions">
        <button className="button button-primary" disabled={pending}>{editingId == null ? "Add event" : "Save event"}</button>
        {editingId != null ? <button className="action-chip" type="button" onClick={() => { setEditingId(null); setForm(emptyForm()); setShowCostItemErrors(false); }}>Cancel edit</button> : null}
      </div>
    </form>
    <div className="vehicle-history-list">{summary?.entries.length ? summary.entries.map((entry) => <article className="vehicle-history-entry" key={entry.id}><div>
      <strong>{entry.eventType[0]!.toUpperCase() + entry.eventType.slice(1)} · {CHF.format(entry.totalCostRappen / 100)}</strong>
      <span>{entry.occurredOn}{entry.odometerKm == null ? "" : ` · ${entry.odometerKm.toLocaleString("en-CH")} km`}{entry.provider ? ` · ${entry.provider}` : ""}</span>
      <p>{entry.description}</p>
      {entry.nextDueOn || entry.nextDueOdometerKm != null ? <small>Next service: {[entry.nextDueOn, entry.nextDueOdometerKm == null ? "" : `${entry.nextDueOdometerKm.toLocaleString("en-CH")} km`].filter(Boolean).join(" · ")}{entry.serviceDue ? " · Due" : ""}</small> : null}
      {entry.documentId ? <small>Document: <VehicleDocumentDownload vehicleId={vehicle.id} documentId={entry.documentId}>{entry.documentTitle || "Download"}</VehicleDocumentDownload></small> : null}
      {entry.items.map((item) => <small key={item.id}>{item.description}: {CHF.format(item.costRappen / 100)}</small>)}
    </div><div className="vehicle-actions"><button className="action-chip" type="button" disabled={pending} onClick={() => edit(entry)}>Edit</button><button className="action-chip" type="button" disabled={pending} onClick={() => void remove(entry.id)}>Delete</button></div></article>) : <p className="vehicle-empty-copy">No service or vehicle events yet.</p>}</div>
  </section>;
}
