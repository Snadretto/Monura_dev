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
  createVehicle,
  createVehicleDocument,
  createVehicleVignette,
  deleteVehicle,
  deleteVehicleDocument,
  getVehicleCostSummary,
  getVehicleDocumentFile,
  getVehicleDocuments
} from "@/lib/server/modules/vehicles/service";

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
    await ensureDatabase();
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
});
