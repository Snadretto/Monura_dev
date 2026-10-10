"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type {
  Vehicle,
  VehicleDocumentsSummary,
  VehicleOcrDraft,
  VehicleOcrSummary,
  VehicleOcrTargetEventType
} from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
type ReviewItem = { description: string; cost: string };

function ReviewCard({
  vehicle,
  draft,
  pending,
  onPending,
  onSummary,
  onConfirmed,
  onNotice
}: {
  vehicle: Vehicle;
  draft: VehicleOcrDraft;
  pending: boolean;
  onPending: (pending: boolean) => void;
  onSummary: (summary: VehicleOcrSummary) => void;
  onConfirmed: () => void;
  onNotice: (notice: string) => void;
}) {
  const requestJson = useVehicleApi();
  const [provider, setProvider] = useState(draft.provider);
  const [occurredOn, setOccurredOn] = useState(draft.occurredOn || "");
  const [odometerKm, setOdometerKm] = useState(draft.odometerKm?.toString() || "");
  const [description, setDescription] = useState(draft.description);
  const [items, setItems] = useState<ReviewItem[]>(draft.items.map((item) => ({
    description: item.description,
    cost: (item.costRappen / 100).toFixed(2)
  })));

  const reviewBody = () => ({
    provider,
    occurred_on: occurredOn,
    odometer_km: odometerKm,
    description,
    items
  });

  async function save(): Promise<void> {
    if (pending) return;
    onPending(true);
    try {
      const response = await requestJson<{ ocr: VehicleOcrSummary }>(
        `/api/vehicles/${vehicle.id}/ocr-drafts/${draft.id}`,
        { method: "PUT", body: JSON.stringify(reviewBody()) }
      );
      onSummary(response.ocr);
      onNotice("OCR draft saved. No vehicle costs were created yet.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "OCR draft could not be saved.");
    } finally {
      onPending(false);
    }
  }

  async function confirm(): Promise<void> {
    if (pending || !window.confirm("Create a vehicle event and costs from this reviewed invoice?")) return;
    onPending(true);
    try {
      await requestJson<{ ocr: VehicleOcrSummary }>(
        `/api/vehicles/${vehicle.id}/ocr-drafts/${draft.id}`,
        { method: "PUT", body: JSON.stringify(reviewBody()) }
      );
      const response = await requestJson<{ ocr: VehicleOcrSummary }>(
        `/api/vehicles/${vehicle.id}/ocr-drafts/${draft.id}/confirm`,
        { method: "POST" }
      );
      onSummary(response.ocr);
      onConfirmed();
      onNotice("Invoice confirmed and vehicle event created.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "OCR draft could not be confirmed.");
    } finally {
      onPending(false);
    }
  }

  async function remove(): Promise<void> {
    if (pending || !window.confirm("Delete this unconfirmed OCR draft?")) return;
    onPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/ocr-drafts/${draft.id}`, { method: "DELETE" });
      onNotice("OCR draft deleted. The protected document remains available.");
      const response = await requestJson<{ ocr: VehicleOcrSummary }>(`/api/vehicles/${vehicle.id}/ocr-drafts`);
      onSummary(response.ocr);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "OCR draft could not be deleted.");
    } finally {
      onPending(false);
    }
  }

  function updateItem(index: number, field: keyof ReviewItem, value: string): void {
    setItems((current) => current.map((item, position) => position === index ? { ...item, [field]: value } : item));
  }

  return <article className="vehicle-activity-form" data-household-draft>
    <h3>Review invoice: {draft.documentTitle}</h3>
    <p>Recognition confidence: {Math.round(draft.confidence * 100)}%. Check every value before confirmation.</p>
    <div className="form-grid">
      <label><span>Event type</span><input value={draft.targetEventType} disabled /></label>
      <label><span>Provider</span><input value={provider} onChange={(event) => setProvider(event.target.value)} /></label>
      <label><span>Invoice date</span><input required type="date" value={occurredOn} onChange={(event) => setOccurredOn(event.target.value)} /></label>
      <label><span>Odometer reading (km)</span><input type="number" min="0" step="0.001" value={odometerKm} onChange={(event) => setOdometerKm(event.target.value)} /></label>
    </div>
    <label><span>Event description</span><input required value={description} onChange={(event) => setDescription(event.target.value)} /></label>
    <div className="vehicle-history-list">
      {items.map((item, index) => <div className="form-grid" key={index}>
        <label><span>Cost item {index + 1}</span><input required value={item.description} onChange={(event) => updateItem(index, "description", event.target.value)} /></label>
        <label><span>Cost (CHF)</span><input required type="number" min="0" step="0.01" value={item.cost} onChange={(event) => updateItem(index, "cost", event.target.value)} /></label>
        <button className="action-chip" type="button" disabled={pending} data-household-edit onClick={() => setItems((current) => current.filter((_, position) => position !== index))}>Remove item</button>
      </div>)}
      <button className="button button-secondary" type="button" disabled={pending || items.length >= 100} data-household-edit onClick={() => setItems((current) => [...current, { description: "", cost: "" }])}>Add cost item</button>
    </div>
    <div className="vehicle-actions">
      <button className="button button-secondary" type="button" disabled={pending} onClick={() => void save()}>Save draft</button>
      <button className="button button-primary" type="button" disabled={pending || !occurredOn || !items.length} onClick={() => void confirm()}>Review and create event</button>
      <button className="action-chip" type="button" disabled={pending} onClick={() => void remove()}>Delete draft</button>
    </div>
  </article>;
}

export function VehicleOcrPanel({ vehicle, onConfirmed }: { vehicle: Vehicle; onConfirmed: () => void }) {
  const requestJson = useVehicleApi();
  const [summary, setSummary] = useState<VehicleOcrSummary | null>(null);
  const [documents, setDocuments] = useState<VehicleDocumentsSummary["documents"]>([]);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    document_id: "",
    target_event_type: "service" as VehicleOcrTargetEventType,
    raw_text: ""
  });

  async function load(): Promise<void> {
    const [ocrResponse, documentResponse] = await Promise.all([
      requestJson<{ ocr: VehicleOcrSummary }>(`/api/vehicles/${vehicle.id}/ocr-drafts`),
      requestJson<{ documents: VehicleDocumentsSummary }>(`/api/vehicles/${vehicle.id}/documents`)
    ]);
    setSummary(ocrResponse.ocr);
    setDocuments(documentResponse.documents.documents);
  }

  async function reloadDocuments(): Promise<void> {
    const response = await requestJson<{ documents: VehicleDocumentsSummary }>(`/api/vehicles/${vehicle.id}/documents`);
    setDocuments(response.documents.documents);
  }

  useEffect(() => {
    void load().catch((error) => setNotice(error instanceof Error ? error.message : "Invoice OCR could not be loaded."));
  }, [vehicle.id]);

  async function createDraft(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await requestJson<{ ocr: VehicleOcrSummary }>(`/api/vehicles/${vehicle.id}/ocr-drafts`, {
        method: "POST",
        body: JSON.stringify(form)
      });
      setSummary(response.ocr);
      setForm((current) => ({ ...current, document_id: "", raw_text: "" }));
      setNotice("OCR draft created. Review it below; no costs have been booked.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "OCR draft could not be created.");
    } finally {
      setPending(false);
    }
  }

  return <section className="vehicle-activity-section vehicle-events-section vehicle-section-accent vehicle-section-accent--ocr" aria-label="Invoice OCR review">
    <div className="vehicle-activity-summary">
      <div><span>Unconfirmed invoice drafts</span><strong>{summary?.drafts.filter((draft) => draft.status === "draft").length || 0}</strong></div>
      <div><span>OCR adapter</span><strong>{summary?.adapterConfigured ? "Configured" : "Manual text"}</strong></div>
    </div>
    {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
    <form className="vehicle-activity-form" onSubmit={(event) => void createDraft(event)}>
      <h3>Extract protected invoice</h3>
      <p>Select an uploaded invoice. Recognition always creates an editable draft and never books costs automatically.</p>
      <div className="form-grid">
        <label><span>Protected document</span><select required value={form.document_id} onFocus={() => void reloadDocuments()} onChange={(event) => setForm((current) => ({ ...current, document_id: event.target.value }))}>
          <option value="">Select document</option>
          {documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
        </select></label>
        <label><span>Create event as</span><select value={form.target_event_type} onChange={(event) => setForm((current) => ({ ...current, target_event_type: event.target.value as VehicleOcrTargetEventType }))}>
          <option value="service">Service</option><option value="repair">Repair</option><option value="cleaning">Cleaning</option>
        </select></label>
      </div>
      <label><span>Recognized invoice text {summary?.adapterConfigured ? "(optional override)" : "(required without OCR adapter)"}</span><textarea rows={7} required={!summary?.adapterConfigured} placeholder="Paste the OCR text here, including date, odometer and line-item amounts." value={form.raw_text} onChange={(event) => setForm((current) => ({ ...current, raw_text: event.target.value }))} /></label>
      <button className="button button-primary" disabled={pending || !form.document_id || (!summary?.adapterConfigured && !form.raw_text.trim())}>Create review draft</button>
    </form>
    <div className="vehicle-history-list">
      {summary?.drafts.map((draft) => draft.status === "draft" ? <ReviewCard
        key={`${draft.id}-${draft.updatedAt}`}
        vehicle={vehicle}
        draft={draft}
        pending={pending}
        onPending={setPending}
        onSummary={setSummary}
        onConfirmed={onConfirmed}
        onNotice={setNotice}
      /> : <article className="vehicle-history-entry" key={draft.id}>
        <div><strong>{draft.documentTitle} · {CHF.format(draft.totalCostRappen / 100)}</strong><span>Confirmed as {draft.targetEventType} event #{draft.confirmedEventId}</span><p>{draft.occurredOn} · {draft.provider || "No provider"}</p></div>
      </article>)}
      {!summary?.drafts.length ? <p className="vehicle-empty-copy">No invoice OCR drafts yet.</p> : null}
    </div>
  </section>;
}
