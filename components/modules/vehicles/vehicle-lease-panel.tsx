"use client";

import React, { useEffect, useState, type FormEvent } from "react";

import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleDocumentsSummary, VehicleLeaseSummary } from "@/lib/types";

const CHF = new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" });
const NUMBER = new Intl.NumberFormat("en-CH", { maximumFractionDigits: 1 });

type Props = { vehicle: Vehicle; onCostsChanged: () => void };

function message(error: unknown): string {
  return error instanceof Error ? error.message : "The leasing request failed.";
}

function emptyForm(vehicle: Vehicle) {
  return {
    contract_start: vehicle.acquisitionDate || "",
    contract_end: "",
    rate: "",
    payment_interval: "monthly",
    distance_limit_type: "total",
    distance_limit_km: "",
    start_odometer_km: vehicle.acquisitionOdometerKm?.toString() || "",
    document_id: "",
    notes: ""
  };
}

function formFromLease(lease: VehicleLeaseSummary) {
  return {
    contract_start: lease.contractStart,
    contract_end: lease.contractEnd,
    rate: (lease.rateRappen / 100).toFixed(2),
    payment_interval: lease.paymentInterval,
    distance_limit_type: lease.distanceLimitType,
    distance_limit_km: lease.distanceLimitKm.toString(),
    start_odometer_km: lease.startOdometerKm.toString(),
    document_id: lease.documentId?.toString() || "",
    notes: lease.notes
  };
}

export function VehicleLeasePanel({ vehicle, onCostsChanged }: Props) {
  const requestJson = useVehicleApi();
  const [lease, setLease] = useState<VehicleLeaseSummary | null>(null);
  const [documents, setDocuments] = useState<VehicleDocumentsSummary["documents"]>([]);
  const [form, setForm] = useState(() => emptyForm(vehicle));
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function refreshDocuments(): Promise<void> {
    const payload = await requestJson<{ documents: VehicleDocumentsSummary }>(`/api/vehicles/${vehicle.id}/documents`);
    setDocuments(payload.documents.documents);
  }

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void Promise.all([
      requestJson<{ lease: VehicleLeaseSummary | null }>(`/api/vehicles/${vehicle.id}/lease`, { signal: controller.signal }),
      requestJson<{ documents: VehicleDocumentsSummary }>(`/api/vehicles/${vehicle.id}/documents`, { signal: controller.signal })
    ]).then(([leasePayload, documentPayload]) => {
      if (controller.signal.aborted) return;
      setLease(leasePayload.lease);
      setDocuments(documentPayload.documents.documents);
      setForm(leasePayload.lease ? formFromLease(leasePayload.lease) : emptyForm(vehicle));
    }).catch((error) => {
      if (!controller.signal.aborted) setNotice(message(error));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [vehicle.id]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const payload = await requestJson<{ lease: VehicleLeaseSummary }>(`/api/vehicles/${vehicle.id}/lease`, {
        method: "PUT", body: JSON.stringify(form)
      });
      setLease(payload.lease);
      setForm(formFromLease(payload.lease));
      onCostsChanged();
      setNotice("Lease contract saved.");
    } catch (error) {
      setNotice(message(error));
    } finally {
      setPending(false);
    }
  }

  async function remove(): Promise<void> {
    if (pending || !window.confirm("Delete this lease contract?")) return;
    setPending(true);
    setNotice(null);
    try {
      await requestJson(`/api/vehicles/${vehicle.id}/lease`, { method: "DELETE" });
      setLease(null);
      setForm(emptyForm(vehicle));
      onCostsChanged();
      setNotice("Lease contract deleted.");
    } catch (error) {
      setNotice(message(error));
    } finally {
      setPending(false);
    }
  }

  return <section className="vehicle-activity-section vehicle-section-accent vehicle-section-accent--leasing" aria-label="Leasing">
    <div className="panel-heading">
      <div><p className="panel-kicker">Leasing</p><h2>Lease contract and distance allowance</h2></div>
      {lease ? <button className="action-chip" type="button" disabled={pending} onClick={() => void remove()}>Delete contract</button> : null}
    </div>
    {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
    {loading ? <article className="empty-state"><strong>Loading lease contract...</strong></article> : <>
      {lease ? <>
        {lease.warning ? <article className="empty-state vehicle-lease-warning"><strong>Distance allowance warning</strong><p>{lease.remainingDistanceKm < 0 ? `The allowance has been exceeded by ${NUMBER.format(Math.abs(lease.remainingDistanceKm))} km.` : `At the current pace, an excess of ${NUMBER.format(lease.projectedExcessDistanceKm)} km is projected.`}</p></article> : null}
        <div className="vehicle-activity-summary" aria-label="Lease progress">
          <div><span>Driven since lease start</span><strong>{NUMBER.format(lease.distanceDrivenKm)} km</strong></div>
          <div><span>Included distance</span><strong>{NUMBER.format(lease.includedDistanceKm)} km</strong></div>
          <div><span>Remaining distance</span><strong>{NUMBER.format(lease.remainingDistanceKm)} km</strong></div>
          <div><span>Available per remaining month</span><strong>{NUMBER.format(lease.availableDistancePerMonthKm)} km</strong></div>
          <div><span>Projected contract distance</span><strong>{NUMBER.format(lease.projectedTotalDistanceKm)} km</strong></div>
          <div><span>Lease costs paid</span><strong>{CHF.format(lease.accruedCostRappen / 100)}</strong></div>
        </div>
        <p className="vehicle-empty-copy">{lease.remainingContractMonths} remaining month(s) · {lease.paymentCount} of {lease.totalPaymentCount} payments · Contract total {CHF.format(lease.totalContractCostRappen / 100)}{lease.documentTitle ? ` · Document: ${lease.documentTitle}` : ""}</p>
      </> : <article className="empty-state"><strong>No lease contract recorded.</strong><p>Add the contract terms to track the distance allowance and include due lease payments in vehicle costs.</p></article>}
      <form className="vehicle-activity-form" onSubmit={(event) => void save(event)}>
        <h3>{lease ? "Edit lease contract" : "Add lease contract"}</h3>
        <div className="form-grid">
          <label><span>Contract start</span><input type="date" required value={form.contract_start} onChange={(event) => setForm((current) => ({ ...current, contract_start: event.target.value }))} /></label>
          <label><span>Contract end</span><input type="date" required value={form.contract_end} onChange={(event) => setForm((current) => ({ ...current, contract_end: event.target.value }))} /></label>
          <label><span>Rate (CHF)</span><input type="number" min="0" step="0.01" required value={form.rate} onChange={(event) => setForm((current) => ({ ...current, rate: event.target.value }))} /></label>
          <label><span>Payment interval</span><select value={form.payment_interval} onChange={(event) => setForm((current) => ({ ...current, payment_interval: event.target.value }))}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></label>
          <label><span>Distance allowance</span><select value={form.distance_limit_type} onChange={(event) => setForm((current) => ({ ...current, distance_limit_type: event.target.value }))}><option value="total">Total contract allowance</option><option value="annual">Annual allowance</option></select></label>
          <label><span>{form.distance_limit_type === "annual" ? "Annual allowance (km)" : "Total allowance (km)"}</span><input type="number" min="0" step="0.001" required value={form.distance_limit_km} onChange={(event) => setForm((current) => ({ ...current, distance_limit_km: event.target.value }))} /></label>
          <label><span>Odometer at lease start (km)</span><input type="number" min="0" step="0.001" required value={form.start_odometer_km} onChange={(event) => setForm((current) => ({ ...current, start_odometer_km: event.target.value }))} /></label>
          <label><span>Contract document</span><select value={form.document_id} onFocus={() => void refreshDocuments().catch((error) => setNotice(message(error)))} onChange={(event) => setForm((current) => ({ ...current, document_id: event.target.value }))}><option value="">No linked document</option>{documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label>
        </div>
        <label><span>Notes</span><textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
        <button className="button button-primary" type="submit" disabled={pending}>{lease ? "Save lease changes" : "Add lease contract"}</button>
      </form>
    </>}
  </section>;
}
