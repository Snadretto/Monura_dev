"use client";

import React, { useEffect, useState, type FormEvent } from "react";
import { useVehicleApi } from "@/components/modules/vehicles/vehicle-api";
import type { Vehicle, VehicleTechnicalProfile } from "@/lib/types";

type AttributeForm = { name: string; value: string; unit: string };
type Form = {
  type_approval_number: string; power_kw: string; displacement_cc: string;
  curb_weight_kg: string; gross_weight_kg: string; payload_kg: string;
  towing_capacity_kg: string; seats: string; notes: string; attributes: AttributeForm[];
};

function emptyForm(): Form {
  return { type_approval_number: "", power_kw: "", displacement_cc: "", curb_weight_kg: "",
    gross_weight_kg: "", payload_kg: "", towing_capacity_kg: "", seats: "", notes: "", attributes: [] };
}
function fromProfile(profile: VehicleTechnicalProfile): Form {
  return {
    type_approval_number: profile.typeApprovalNumber,
    power_kw: profile.powerKw?.toString() || "", displacement_cc: profile.displacementCc?.toString() || "",
    curb_weight_kg: profile.curbWeightKg?.toString() || "", gross_weight_kg: profile.grossWeightKg?.toString() || "",
    payload_kg: profile.payloadKg?.toString() || "", towing_capacity_kg: profile.towingCapacityKg?.toString() || "",
    seats: profile.seats?.toString() || "", notes: profile.notes,
    attributes: profile.attributes.map(({ name, value, unit }) => ({ name, value, unit }))
  };
}

export function VehicleTechnicalPanel({ vehicle }: { vehicle: Vehicle }) {
  const requestJson = useVehicleApi();
  const [profile, setProfile] = useState<VehicleTechnicalProfile | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void requestJson<{ technical: VehicleTechnicalProfile }>(`/api/vehicles/${vehicle.id}/technical`)
      .then(({ technical }) => { setProfile(technical); setForm(fromProfile(technical)); })
      .catch((error) => setNotice(error instanceof Error ? error.message : "Technical data could not be loaded."));
  }, [vehicle.id]);

  function updateAttribute(index: number, field: keyof AttributeForm, value: string): void {
    setForm((current) => ({ ...current, attributes: current.attributes.map((attribute, position) =>
      position === index ? { ...attribute, [field]: value } : attribute) }));
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault(); if (pending) return;
    setPending(true); setNotice(null);
    try {
      const payload = await requestJson<{ technical: VehicleTechnicalProfile }>(`/api/vehicles/${vehicle.id}/technical`, {
        method: "PUT", body: JSON.stringify(form)
      });
      setProfile(payload.technical); setForm(fromProfile(payload.technical)); setNotice("Technical data saved.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Technical data could not be saved."); }
    finally { setPending(false); }
  }

  const completedCoreFields = profile ? [profile.typeApprovalNumber, profile.powerKw, profile.displacementCc,
    profile.curbWeightKg, profile.grossWeightKg, profile.payloadKg, profile.towingCapacityKg, profile.seats]
    .filter((value) => value != null && value !== "").length : 0;

  return <section className="vehicle-activity-section vehicle-section-accent vehicle-section-accent--technical" aria-label="Technical vehicle data">
    <div className="vehicle-activity-summary">
      <div><span>Technical core fields</span><strong>{completedCoreFields}/8</strong></div>
      <div><span>Additional specifications</span><strong>{profile?.attributes.length || 0}</strong></div>
    </div>
    {notice ? <p className="vehicles-notice" role="status">{notice}</p> : null}
    <form className="vehicle-activity-form" onSubmit={(event) => void save(event)}>
      <h3>Type approval and technical data</h3>
      <div className="form-grid">
        <label><span>Type approval number</span><input value={form.type_approval_number} onChange={(event) => setForm((current) => ({ ...current, type_approval_number: event.target.value }))} /></label>
        <label><span>Power (kW)</span><input type="number" min="0" step="0.001" value={form.power_kw} onChange={(event) => setForm((current) => ({ ...current, power_kw: event.target.value }))} /></label>
        <label><span>Engine displacement (cc)</span><input type="number" min="0" step="1" value={form.displacement_cc} onChange={(event) => setForm((current) => ({ ...current, displacement_cc: event.target.value }))} /></label>
        <label><span>Curb weight (kg)</span><input type="number" min="0" step="0.001" value={form.curb_weight_kg} onChange={(event) => setForm((current) => ({ ...current, curb_weight_kg: event.target.value }))} /></label>
        <label><span>Gross weight (kg)</span><input type="number" min="0" step="0.001" value={form.gross_weight_kg} onChange={(event) => setForm((current) => ({ ...current, gross_weight_kg: event.target.value }))} /></label>
        <label><span>Payload (kg)</span><input type="number" min="0" step="0.001" value={form.payload_kg} onChange={(event) => setForm((current) => ({ ...current, payload_kg: event.target.value }))} /></label>
        <label><span>Towing capacity (kg)</span><input type="number" min="0" step="0.001" value={form.towing_capacity_kg} onChange={(event) => setForm((current) => ({ ...current, towing_capacity_kg: event.target.value }))} /></label>
        <label><span>Seats</span><input type="number" min="0" max="200" step="1" value={form.seats} onChange={(event) => setForm((current) => ({ ...current, seats: event.target.value }))} /></label>
      </div>
      <div className="vehicle-history-list">
        {form.attributes.map((attribute, index) => <div className="form-grid" key={index}>
          <label><span>Specification</span><input required value={attribute.name} onChange={(event) => updateAttribute(index, "name", event.target.value)} /></label>
          <label><span>Value</span><input required value={attribute.value} onChange={(event) => updateAttribute(index, "value", event.target.value)} /></label>
          <label><span>Unit</span><input value={attribute.unit} onChange={(event) => updateAttribute(index, "unit", event.target.value)} /></label>
          <button className="action-chip" type="button" data-household-edit onClick={() => setForm((current) => ({ ...current, attributes: current.attributes.filter((_, position) => position !== index) }))}>Remove specification</button>
        </div>)}
      </div>
      <button className="button button-secondary" type="button" data-household-edit onClick={() => setForm((current) => ({ ...current, attributes: [...current.attributes, { name: "", value: "", unit: "" }] }))}>Add specification</button>
      <label><span>Technical notes</span><textarea rows={3} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
      <button className="button button-primary" type="submit" disabled={pending}>Save technical data</button>
    </form>
  </section>;
}
