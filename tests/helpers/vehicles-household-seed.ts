import * as v from "@/lib/server/modules/vehicles/service";
import type { HouseholdContext } from "@/lib/server/households/context";
const date = "2026-07-10";
const pdf = () => new File(["%PDF-1.7\nprivate fixture"], "invoice.pdf", { type: "application/pdf" });
const event = { event_type: "service", occurred_on: date, description: "Service", next_due_on: "2027-07-10", items: [{ description: "Labour", cost: 20 }] };
const lease = { contract_start: "2026-01-01", contract_end: "2026-12-31", rate: 100, payment_interval: "monthly", distance_limit_type: "total", distance_limit_km: 10000, start_odometer_km: 1000 };
const tire = { name: "Same tires", tire_type: "summer", purchase_cost: 50 };
export async function seedVehicle(c: HouseholdContext, name = "Same car") {
    const vehicle = await v.createVehicle(c, { name, vehicle_type: "car", ownership_type: "leased", energy_type: "petrol", acquisition_date: "2026-01-01", acquisition_odometer_km: 1000 });
    const id = vehicle.id;
    const mileage = await v.createVehicleMileageEntry(c, id, { entry_type: "odometer", occurred_on: "2026-01-01", odometer_km: 1000 });
    const energy = await v.createVehicleEnergyEntry(c, id, { occurred_on: date, odometer_km: 1100, energy_type: "petrol", quantity: 10, unit: "l", total_cost: 15 });
    await v.updateVehicleTechnicalProfile(c, id, { power_kw: 100, attributes: [{ name: "Color", value: "Red" }] });
    const documents = await v.createVehicleDocument(c, id, { document_type: "invoice", title: name, notes: "" }, pdf());
    const documentId = documents!.documents[0].id;
    const events = await v.createVehicleEvent(c, id, { ...event, document_id: documentId });
    const tires = await v.createVehicleTireSet(c, id, tire);
    await v.mountVehicleTireSet(c, id, tires!.sets[0].id, { mounted_on: date, odometer_km: 1100 });
    await v.upsertVehicleLease(c, id, { ...lease, document_id: documentId });
    const docs = await v.createVehicleVignette(c, id, { country: "CH", vignette_type: "Motorway", valid_from: "2026-01-01", valid_until: "2026-12-31", cost: 40, document_id: documentId });
    const ocr = await v.createVehicleOcrDraft(c, id, { document_id: documentId, target_event_type: "service", raw_text: "Garage\n10.07.2026\nOil 10.00\nTotal 10.00" });
    return { vehicle, documentId, eventId: events!.entries[0].id, tireId: tires!.sets[0].id, vignetteId: docs!.vignettes[0].id, draftId: ocr!.drafts[0].id, mileageId: mileage!.entries[0].id, energyId: energy!.entries[0].id };
}
