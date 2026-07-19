"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { requestJson } from "@/lib/client/api-client";
import type {
  Vehicle,
  VehicleDocumentsSummary,
  VehicleDocumentType
} from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
const today = () => new Date().toISOString().slice(0, 10);

type VehicleDocumentsPanelProps = {
  vehicle: Vehicle;
  onCostsChanged: () => void;
};

export function VehicleDocumentsPanel({ vehicle, onCostsChanged }: VehicleDocumentsPanelProps) {
  const [summary, setSummary] = useState<VehicleDocumentsSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [documentForm, setDocumentForm] = useState({
    document_type: "other" as VehicleDocumentType,
    title: "",
    notes: ""
  });
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [vignetteForm, setVignetteForm] = useState({
    country: "",
    region: "",
    vignette_type: "",
    registration_reference: "",
    valid_from: today(),
    valid_until: "",
    cost: "",
    remind_on: "",
    document_id: "",
    notes: ""
  });

  async function load(): Promise<void> {
    const response = await requestJson<{ documents: VehicleDocumentsSummary }>(
      `/api/vehicles/${vehicle.id}/documents`
    );
    setSummary(response.documents);
  }

  useEffect(() => {
    void load().catch((error) => {
      setNotice(error instanceof Error ? error.message : "Documents could not be loaded.");
    });
  }, [vehicle.id]);

  async function addDocument(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!documentFile || pending) return;
    setPending(true);
    setNotice(null);
    try {
      const body = new FormData();
      body.set("document_type", documentForm.document_type);
      body.set("title", documentForm.title);
      body.set("notes", documentForm.notes);
      body.set("file", documentFile);
      const response = await requestJson<{ documents: VehicleDocumentsSummary }>(
        `/api/vehicles/${vehicle.id}/documents`,
        { method: "POST", body }
      );
      setSummary(response.documents);
      setDocumentForm((current) => ({ ...current, title: "", notes: "" }));
      setDocumentFile(null);
      setFileInputKey((current) => current + 1);
      setNotice("Document uploaded.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Document upload failed.");
    } finally {
      setPending(false);
    }
  }

  async function removeDocument(documentId: number): Promise<void> {
    if (pending || !window.confirm("Delete this document permanently?")) return;
    setPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/documents/${documentId}`, { method: "DELETE" });
      await load();
      setNotice("Document deleted.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Document could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  async function addVignette(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await requestJson<{ documents: VehicleDocumentsSummary }>(
        `/api/vehicles/${vehicle.id}/vignettes`,
        { method: "POST", body: JSON.stringify(vignetteForm) }
      );
      setSummary(response.documents);
      setVignetteForm((current) => ({
        ...current,
        country: "",
        region: "",
        vignette_type: "",
        registration_reference: "",
        valid_until: "",
        cost: "",
        remind_on: "",
        document_id: "",
        notes: ""
      }));
      onCostsChanged();
      setNotice("Vignette added.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Vignette could not be added.");
    } finally {
      setPending(false);
    }
  }

  async function removeVignette(vignetteId: number): Promise<void> {
    if (pending || !window.confirm("Delete this vignette?")) return;
    setPending(true);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/vignettes/${vignetteId}`, { method: "DELETE" });
      await load();
      onCostsChanged();
      setNotice("Vignette deleted.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Vignette could not be deleted.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="vehicle-activity-section vehicle-events-section" aria-label="Documents and vignettes">
      <div className="vehicle-activity-summary">
        <div><span>Documents</span><strong>{summary?.documents.length || 0}</strong></div>
        <div><span>Vignette costs</span><strong>{CHF.format((summary?.vignetteCostRappen || 0) / 100)}</strong></div>
      </div>

      {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}

      <form className="vehicle-activity-form" onSubmit={(event) => void addDocument(event)}>
        <h3>Upload protected document</h3>
        <p>PDF, JPEG, PNG or WebP up to 10 MB. Files are available only through the authenticated download.</p>
        <div className="form-grid">
          <label>
            <span>Document type</span>
            <select value={documentForm.document_type} onChange={(event) => setDocumentForm((current) => ({ ...current, document_type: event.target.value as VehicleDocumentType }))}>
              <option value="registration">Registration</option>
              <option value="insurance">Insurance</option>
              <option value="invoice">Invoice</option>
              <option value="receipt">Receipt</option>
              <option value="contract">Contract</option>
              <option value="vignette">Vignette</option>
              <option value="service">Service</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label><span>Title</span><input required value={documentForm.title} onChange={(event) => setDocumentForm((current) => ({ ...current, title: event.target.value }))} /></label>
          <label><span>File</span><input key={fileInputKey} required type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => setDocumentFile(event.target.files?.[0] || null)} /></label>
        </div>
        <label><span>Document notes</span><input value={documentForm.notes} onChange={(event) => setDocumentForm((current) => ({ ...current, notes: event.target.value }))} /></label>
        <button className="button button-primary" disabled={pending || !documentFile}>Upload document</button>
      </form>

      <div className="vehicle-history-list">
        {summary?.documents.length ? summary.documents.map((document) => (
          <article className="vehicle-history-entry" key={document.id}>
            <div>
              <strong>{document.title}</strong>
              <span>{document.documentType} · {document.fileName} · {(document.sizeBytes / 1024).toLocaleString("en-CH", { maximumFractionDigits: 1 })} KB</span>
              {document.notes ? <p>{document.notes}</p> : null}
            </div>
            <div className="vehicle-actions">
              <a className="button button-secondary" href={`/api/vehicles/${vehicle.id}/documents/${document.id}/file`}>Download</a>
              <button className="action-chip" type="button" disabled={pending} onClick={() => void removeDocument(document.id)}>Delete</button>
            </div>
          </article>
        )) : <p className="vehicle-empty-copy">No vehicle documents yet.</p>}
      </div>

      <form className="vehicle-activity-form" onSubmit={(event) => void addVignette(event)}>
        <h3>Add vignette or permit</h3>
        <div className="form-grid">
          <label><span>Country</span><input required value={vignetteForm.country} onChange={(event) => setVignetteForm((current) => ({ ...current, country: event.target.value }))} /></label>
          <label><span>Region</span><input value={vignetteForm.region} onChange={(event) => setVignetteForm((current) => ({ ...current, region: event.target.value }))} /></label>
          <label><span>Type</span><input required placeholder="Motorway vignette, low emission zone..." value={vignetteForm.vignette_type} onChange={(event) => setVignetteForm((current) => ({ ...current, vignette_type: event.target.value }))} /></label>
          <label><span>Registration / reference</span><input value={vignetteForm.registration_reference} onChange={(event) => setVignetteForm((current) => ({ ...current, registration_reference: event.target.value }))} /></label>
          <label><span>Valid from</span><input required type="date" value={vignetteForm.valid_from} onChange={(event) => setVignetteForm((current) => ({ ...current, valid_from: event.target.value }))} /></label>
          <label><span>Valid until</span><input type="date" value={vignetteForm.valid_until} onChange={(event) => setVignetteForm((current) => ({ ...current, valid_until: event.target.value }))} /></label>
          <label><span>Cost (CHF)</span><input type="number" min="0" step="0.01" value={vignetteForm.cost} onChange={(event) => setVignetteForm((current) => ({ ...current, cost: event.target.value }))} /></label>
          <label><span>Reminder date</span><input type="date" value={vignetteForm.remind_on} onChange={(event) => setVignetteForm((current) => ({ ...current, remind_on: event.target.value }))} /></label>
          <label>
            <span>Linked document</span>
            <select value={vignetteForm.document_id} onChange={(event) => setVignetteForm((current) => ({ ...current, document_id: event.target.value }))}>
              <option value="">No document</option>
              {summary?.documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
            </select>
          </label>
        </div>
        <label><span>Vignette notes</span><input value={vignetteForm.notes} onChange={(event) => setVignetteForm((current) => ({ ...current, notes: event.target.value }))} /></label>
        <button className="button button-primary" disabled={pending}>Add vignette</button>
      </form>

      <div className="vehicle-history-list">
        {summary?.vignettes.length ? summary.vignettes.map((vignette) => (
          <article className="vehicle-history-entry" key={vignette.id}>
            <div>
              <strong>{vignette.country}{vignette.region ? ` · ${vignette.region}` : ""} · {vignette.vignetteType}</strong>
              <span>{vignette.validFrom} – {vignette.validUntil || "No expiry"} · {vignette.status} · {CHF.format(vignette.costRappen / 100)}</span>
              {vignette.registrationReference ? <p>Reference: {vignette.registrationReference}</p> : null}
              {vignette.documentTitle ? <p>Document: {vignette.documentTitle}</p> : null}
              {vignette.reminderDue ? <p>Reminder due since {vignette.remindOn}</p> : null}
            </div>
            <button className="action-chip" type="button" disabled={pending} onClick={() => void removeVignette(vignette.id)}>Delete</button>
          </article>
        )) : <p className="vehicle-empty-copy">No vignettes or permits yet.</p>}
      </div>
    </section>
  );
}
