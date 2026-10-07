import { rm, readdir } from "node:fs/promises";
import path from "node:path";

import { newDb } from "pg-mem";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEST_UPLOAD_ROOT = vi.hoisted(() => {
  const root = "data/test-vehicle-document-uploads";
  process.env.MONURA_UPLOAD_ROOT = root;
  return root;
});

import {
  ensureDatabase,
  type DatabasePool,
  setDatabasePoolForTesting
} from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import {
  confirmVehicleOcrDraft,
  createVehicle,
  createVehicleDocument,
  createVehicleEnergyEntry,
  createVehicleEvent,
  createVehicleMileageEntry,
  createVehicleOcrDraft,
  createVehicleVignette,
  deleteVehicle,
  deleteVehicleDocument,
  getVehicleCostSummary,
  getVehicleDocumentFile,
  getVehicleDocuments,
  getVehicleEvents,
  getVehicleOcrDrafts,
  updateVehicleOcrDraft
} from "@/lib/server/modules/vehicles/service";
import { parseVehicleInvoiceText } from "@/lib/server/modules/vehicles/ocr-service";

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

describe("vehicle documents and vignettes", () => {
  let pool: DatabasePool & { end?: () => Promise<void> };

  beforeEach(async () => {
    process.env.MONURA_ENABLED_MODULES = "vehicles";
    await rm(TEST_UPLOAD_ROOT, { recursive: true, force: true });
    const memoryDb = newDb();
    const adapter = memoryDb.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool & { end?: () => Promise<void> };
    setDatabasePoolForTesting(pool);
    await ensureDatabase(["vehicles"]);
  });

  afterEach(async () => {
    if (pool.end) await pool.end();
    setDatabasePoolForTesting(null);
    if (originalEnabledModules === undefined) delete process.env.MONURA_ENABLED_MODULES;
    else process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  });

  afterAll(async () => {
    await rm(TEST_UPLOAD_ROOT, { recursive: true, force: true });
  });

  it("stores a protected document, verifies it, and links it to a priced vignette", async () => {
    const vehicle = await createVehicle({ name: "Touring car", vehicle_type: "car" });
    const pdfBytes = new TextEncoder().encode("%PDF-1.7\nprivate vehicle document");
    const file = new File([pdfBytes], "../../Swiss vignette.pdf", { type: "application/pdf" });

    let summary = await createVehicleDocument(vehicle.id, {
      document_type: "vignette",
      title: "Swiss vignette receipt",
      notes: "Purchased online"
    }, file);

    expect(summary?.documents[0]).toMatchObject({
      documentType: "vignette",
      fileName: "Swiss vignette.pdf",
      mimeType: "application/pdf",
      sizeBytes: pdfBytes.length,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
    const documentId = summary!.documents[0]!.id;
    const stored = await getVehicleDocumentFile(vehicle.id, documentId);
    expect(stored?.bytes.equals(Buffer.from(pdfBytes))).toBe(true);

    summary = await createVehicleVignette(vehicle.id, {
      country: "Switzerland",
      region: "National",
      vignette_type: "Motorway vignette",
      registration_reference: "ZH 7",
      valid_from: "2026-01-01",
      valid_until: "2026-12-31",
      cost: "40.00",
      remind_on: "2026-11-01",
      document_id: documentId,
      notes: "Digital vignette"
    });

    expect(summary?.vignettes[0]).toMatchObject({
      country: "Switzerland",
      costRappen: 4000,
      documentId,
      documentTitle: "Swiss vignette receipt"
    });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({
      vignetteCostRappen: 4000,
      totalCostRappen: 4000
    });

    expect(await deleteVehicleDocument(vehicle.id, documentId)).toBe(true);
    expect((await getVehicleDocuments(vehicle.id))?.vignettes[0]?.documentId).toBeNull();
  });

  it("rejects disguised uploads and removes stored files with their vehicle", async () => {
    const vehicle = await createVehicle({ name: "Camper", vehicle_type: "motorhome" });
    await expect(createVehicleDocument(vehicle.id, {
      document_type: "contract",
      title: "Disguised file",
      notes: ""
    }, new File(["not a pdf"], "contract.pdf", { type: "application/pdf" }))).rejects.toThrow(ValidationError);

    await createVehicleDocument(vehicle.id, {
      document_type: "registration",
      title: "Registration",
      notes: ""
    }, new File(["%PDF-1.7\nregistration"], "registration.pdf", { type: "application/pdf" }));

    const vehicleDirectory = path.join(TEST_UPLOAD_ROOT, "vehicles");
    expect(await readdir(vehicleDirectory)).toHaveLength(1);
    expect(await deleteVehicle(vehicle.id)).toBe(true);
    expect(await readdir(vehicleDirectory)).toHaveLength(0);
  });

  it("links an invoice to a scheduled service and derives its due reminder", async () => {
    const vehicle = await createVehicle({ name: "Service car", vehicle_type: "car", energy_type: "petrol" });
    await createVehicleMileageEntry(vehicle.id, { occurred_on: "2026-07-01", entry_type: "odometer", odometer_km: 70_000 });
    await createVehicleEnergyEntry(vehicle.id, {
      occurred_on: "2026-07-15", odometer_km: 70_500, energy_type: "petrol", quantity: 20, unit: "l", total_cost: 35
    });
    const documents = await createVehicleDocument(vehicle.id, {
      document_type: "invoice", title: "Annual service invoice", notes: ""
    }, new File(["%PDF-1.7\nservice"], "service.pdf", { type: "application/pdf" }));
    const documentId = documents!.documents[0]!.id;

    const events = await createVehicleEvent(vehicle.id, {
      event_type: "service", occurred_on: "2026-07-10", odometer_km: 70_400,
      provider: "Garage", description: "Annual service", document_id: documentId,
      next_due_on: "2026-07-19", next_due_odometer_km: 70_450,
      items: [{ description: "Labour", cost: 200 }, { description: "Oil", cost: 80 }]
    });
    expect(events).toMatchObject({
      totalCostRappen: 28_000, serviceReminderDue: true,
      latestService: expect.objectContaining({ documentId, documentTitle: "Annual service invoice", nextDueOn: "2026-07-19", nextDueOdometerKm: 70_450, serviceDue: true })
    });
    expect((await getVehicleEvents(vehicle.id))?.entries[0]?.items).toHaveLength(2);

    expect(await deleteVehicleDocument(vehicle.id, documentId)).toBe(true);
    expect((await getVehicleEvents(vehicle.id))?.entries[0]?.documentId).toBeNull();
  });

  it("parses an invoice into a review draft and creates costs only after confirmation", async () => {
    const recognizedText = [
      "Muster Garage AG",
      "Rechnung 123",
      "Datum 15.07.2026",
      "Kilometerstand: 70'500 km",
      "Arbeit 200.00 CHF",
      "Motoröl 80.00 CHF",
      "Total 280.00 CHF"
    ].join("\n");
    expect(parseVehicleInvoiceText(recognizedText, 0.82)).toMatchObject({
      provider: "Muster Garage AG",
      occurredOn: "2026-07-15",
      odometerKm: 70_500,
      items: [
        expect.objectContaining({ description: "Arbeit", costRappen: 20_000 }),
        expect.objectContaining({ description: "Motoröl", costRappen: 8_000 })
      ]
    });

    const vehicle = await createVehicle({ name: "OCR car", vehicle_type: "car" });
    const documents = await createVehicleDocument(vehicle.id, {
      document_type: "invoice", title: "Garage invoice", notes: ""
    }, new File(["%PDF-1.7\ninvoice"], "invoice.pdf", { type: "application/pdf" }));
    const documentId = documents!.documents[0]!.id;

    let ocr = await createVehicleOcrDraft(vehicle.id, {
      document_id: documentId,
      target_event_type: "service",
      raw_text: recognizedText
    });
    expect(ocr?.drafts[0]).toMatchObject({
      status: "draft", documentId, totalCostRappen: 28_000, confirmedEventId: null
    });
    expect((await getVehicleEvents(vehicle.id))?.entries).toHaveLength(0);
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ eventCostRappen: 0 });

    const draftId = ocr!.drafts[0]!.id;
    ocr = await updateVehicleOcrDraft(vehicle.id, draftId, {
      provider: "Muster Garage AG",
      occurred_on: "2026-07-15",
      odometer_km: "70500",
      description: "Annual service from reviewed invoice",
      items: [
        { description: "Labour", cost: "200.00" },
        { description: "Oil", cost: "80.00" }
      ]
    });
    expect(ocr?.drafts[0]?.description).toBe("Annual service from reviewed invoice");
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ eventCostRappen: 0 });

    ocr = await confirmVehicleOcrDraft(vehicle.id, draftId);
    expect(ocr?.drafts[0]).toMatchObject({ status: "confirmed", confirmedEventId: expect.any(Number) });
    expect((await getVehicleEvents(vehicle.id))?.entries[0]).toMatchObject({
      eventType: "service",
      occurredOn: "2026-07-15",
      odometerKm: 70_500,
      provider: "Muster Garage AG",
      documentId,
      totalCostRappen: 28_000
    });
    expect(await getVehicleCostSummary(vehicle.id)).toMatchObject({ eventCostRappen: 28_000 });
    expect(await confirmVehicleOcrDraft(vehicle.id, draftId)).toBeNull();
    expect((await getVehicleOcrDrafts(vehicle.id))?.drafts[0]?.status).toBe("confirmed");
  });
});
