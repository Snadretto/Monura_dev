import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { MAX_VEHICLE_DOCUMENT_BYTES } from "@/lib/server/config";
import {
  queryModuleDatabase,
  withModuleTransaction,
  type DatabaseExecutor,
  type DatabaseRow
} from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { getModuleUploadDirectory } from "@/lib/server/module-files";
import type {
  VehicleDocument,
  VehicleDocumentsSummary,
  VehicleDocumentType,
  VehicleVignette,
  VehicleVignetteStatus
} from "@/lib/types";

const DOCUMENT_TYPES: VehicleDocumentType[] = [
  "registration",
  "insurance",
  "invoice",
  "receipt",
  "contract",
  "vignette",
  "service",
  "other"
];

const FILE_TYPES = {
  "application/pdf": { extension: "pdf", valid: (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 5)).toString("ascii") === "%PDF-" },
  "image/jpeg": { extension: "jpg", valid: (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  "image/png": { extension: "png", valid: (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 8)).toString("hex") === "89504e470d0a1a0a" },
  "image/webp": { extension: "webp", valid: (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP" }
} as const;

type SupportedMimeType = keyof typeof FILE_TYPES;
type DocumentInput = { documentType: VehicleDocumentType; title: string; notes: string };
type VignetteInput = {
  country: string;
  region: string;
  vignetteType: string;
  registrationReference: string;
  validFrom: string;
  validUntil: string | null;
  costRappen: number;
  remindOn: string | null;
  documentId: number | null;
  notes: string;
};

export type VehicleDocumentFile = {
  document: VehicleDocument;
  bytes: Buffer;
};

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function timestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function onlyFields(body: Record<string, unknown>, allowed: readonly string[]): void {
  const accepted = new Set(allowed);
  const unexpected = Object.keys(body).filter((key) => !accepted.has(key));
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
}

function text(value: unknown, name: string, required = false, maximum = 500): string {
  const result = String(value ?? "").trim();
  if (required && !result) throw new ValidationError(`${name} is required.`);
  if (result.length > maximum) throw new ValidationError(`${name} must be at most ${maximum} characters.`);
  return result;
}

function date(value: unknown, name: string, optional = false): string | null {
  if (optional && (value == null || String(value).trim() === "")) return null;
  const result = String(value ?? "").trim();
  const parsed = new Date(`${result}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new ValidationError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  return result;
}

function money(value: unknown): number {
  const raw = String(value ?? "0").trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) {
    throw new ValidationError("cost must be a non-negative CHF amount with at most two decimals.");
  }
  const result = Math.round(Number(raw.replace(",", ".")) * 100);
  if (!Number.isSafeInteger(result) || result > 2_000_000_000) {
    throw new ValidationError("cost is outside the supported range.");
  }
  return result;
}

function optionalId(value: unknown, name: string): number | null {
  if (value == null || String(value).trim() === "") return null;
  const result = Number(value);
  if (!Number.isInteger(result) || result <= 0) throw new ValidationError(`${name} must be a positive integer.`);
  return result;
}

function normalizeDocument(payload: unknown): DocumentInput {
  const body = object(payload);
  onlyFields(body, ["document_type", "title", "notes"]);
  const documentType = String(body.document_type ?? "").toLowerCase() as VehicleDocumentType;
  if (!DOCUMENT_TYPES.includes(documentType)) {
    throw new ValidationError(`document_type must be one of: ${DOCUMENT_TYPES.join(", ")}.`);
  }
  return {
    documentType,
    title: text(body.title, "title", true, 200),
    notes: text(body.notes, "notes", false, 2000)
  };
}

function normalizeVignette(payload: unknown): VignetteInput {
  const body = object(payload);
  onlyFields(body, ["country", "region", "vignette_type", "registration_reference", "valid_from", "valid_until", "cost", "remind_on", "document_id", "notes"]);
  const validFrom = date(body.valid_from, "valid_from")!;
  const validUntil = date(body.valid_until, "valid_until", true);
  const remindOn = date(body.remind_on, "remind_on", true);
  if (validUntil && validUntil < validFrom) throw new ValidationError("valid_until must not precede valid_from.");
  return {
    country: text(body.country, "country", true, 100),
    region: text(body.region, "region", false, 100),
    vignetteType: text(body.vignette_type, "vignette_type", true, 150),
    registrationReference: text(body.registration_reference, "registration_reference", false, 150),
    validFrom,
    validUntil,
    costRappen: money(body.cost),
    remindOn,
    documentId: optionalId(body.document_id, "document_id"),
    notes: text(body.notes, "notes", false, 2000)
  };
}

function cleanFileName(value: string): string {
  const leaf = value.replaceAll("\\", "/").split("/").pop() || "document";
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (cleaned || "document").slice(0, 240);
}

function storageDirectory(): string {
  return getModuleUploadDirectory("vehicles");
}

function storagePath(storageName: string): string {
  if (!/^[a-f0-9]{48}\.(pdf|jpg|png|webp)$/.test(storageName)) {
    throw new Error("Stored vehicle document name is invalid.");
  }
  const root = storageDirectory();
  const resolved = path.resolve(root, storageName);
  if (path.dirname(resolved) !== root) throw new Error("Stored vehicle document path is invalid.");
  return resolved;
}

function rowToDocument(row: DatabaseRow): VehicleDocument {
  return {
    id: asNumber(row.id),
    vehicleId: asNumber(row.vehicle_id),
    documentType: String(row.document_type) as VehicleDocumentType,
    title: String(row.title),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    sizeBytes: asNumber(row.size_bytes),
    sha256: String(row.sha256),
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function vignetteStatus(validFrom: string, validUntil: string | null, today: string): VehicleVignetteStatus {
  if (validFrom > today) return "upcoming";
  if (validUntil && validUntil < today) return "expired";
  return "valid";
}

function rowToVignette(row: DatabaseRow, today: string): VehicleVignette {
  const validUntil = row.valid_until == null ? null : String(row.valid_until);
  const remindOn = row.remind_on == null ? null : String(row.remind_on);
  const status = vignetteStatus(String(row.valid_from), validUntil, today);
  return {
    id: asNumber(row.id),
    vehicleId: asNumber(row.vehicle_id),
    country: String(row.country),
    region: String(row.region),
    vignetteType: String(row.vignette_type),
    registrationReference: String(row.registration_reference),
    validFrom: String(row.valid_from),
    validUntil,
    costRappen: asNumber(row.cost_rappen),
    remindOn,
    reminderDue: Boolean(remindOn && remindOn <= today && status !== "expired"),
    status,
    documentId: row.document_id == null ? null : asNumber(row.document_id),
    documentTitle: row.document_title == null ? null : String(row.document_title),
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

async function vehicleExists(database: DatabaseExecutor, vehicleId: number): Promise<boolean> {
  return Boolean((await database.query("SELECT 1 FROM vehicles WHERE id=$1", [vehicleId])).rows[0]);
}

async function documentBelongsToVehicle(database: DatabaseExecutor, vehicleId: number, documentId: number | null): Promise<boolean> {
  if (documentId == null) return true;
  return Boolean((await database.query("SELECT 1 FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId])).rows[0]);
}

async function summary(database: DatabaseExecutor, vehicleId: number): Promise<VehicleDocumentsSummary | null> {
  if (!(await vehicleExists(database, vehicleId))) return null;
  const [documents, vignettes] = await Promise.all([
    database.query("SELECT * FROM vehicle_documents WHERE vehicle_id=$1 ORDER BY created_at DESC,id DESC", [vehicleId]),
    database.query(`SELECT v.*,d.title AS document_title FROM vehicle_vignettes v
      LEFT JOIN vehicle_documents d ON d.id=v.document_id
      WHERE v.vehicle_id=$1 ORDER BY v.valid_from DESC,v.id DESC`, [vehicleId])
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const vignetteEntries = vignettes.rows.map((row) => rowToVignette(row, today));
  return {
    vehicleId,
    documents: documents.rows.map(rowToDocument),
    vignetteCostRappen: vignetteEntries.reduce((sum, entry) => sum + entry.costRappen, 0),
    vignettes: vignetteEntries
  };
}

const moduleDatabase: DatabaseExecutor = {
  query: (query, parameters) => queryModuleDatabase("vehicles", query, parameters)
};

export function getVehicleDocuments(vehicleId: number): Promise<VehicleDocumentsSummary | null> {
  return summary(moduleDatabase, vehicleId);
}

export async function createVehicleDocument(vehicleId: number, payload: unknown, file: File): Promise<VehicleDocumentsSummary | null> {
  const input = normalizeDocument(payload);
  if (!(file instanceof File) || file.size <= 0) throw new ValidationError("file is required.");
  if (file.size > MAX_VEHICLE_DOCUMENT_BYTES) {
    throw new ValidationError(`file must not exceed ${MAX_VEHICLE_DOCUMENT_BYTES} bytes.`);
  }
  const mimeType = file.type.toLowerCase() as SupportedMimeType;
  const fileType = FILE_TYPES[mimeType];
  if (!fileType) throw new ValidationError(`file type must be one of: ${Object.keys(FILE_TYPES).join(", ")}.`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!fileType.valid(bytes)) throw new ValidationError("file content does not match its declared MIME type.");

  const storageName = `${randomBytes(24).toString("hex")}.${fileType.extension}`;
  await mkdir(storageDirectory(), { recursive: true, mode: 0o700 });
  await writeFile(storagePath(storageName), bytes, { flag: "wx", mode: 0o600 });
  try {
    const result = await withModuleTransaction("vehicles", async (database) => {
      if (!(await vehicleExists(database, vehicleId))) return null;
      const now = timestamp();
      await database.query(`INSERT INTO vehicle_documents
        (vehicle_id,document_type,title,file_name,storage_name,mime_type,size_bytes,sha256,notes,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`, [
        vehicleId,
        input.documentType,
        input.title,
        cleanFileName(file.name),
        storageName,
        mimeType,
        bytes.length,
        createHash("sha256").update(bytes).digest("hex"),
        input.notes,
        now
      ]);
      return summary(database, vehicleId);
    });
    if (!result) await unlink(storagePath(storageName)).catch(() => undefined);
    return result;
  } catch (error) {
    await unlink(storagePath(storageName)).catch(() => undefined);
    throw error;
  }
}

export async function updateVehicleDocument(vehicleId: number, documentId: number, payload: unknown): Promise<VehicleDocumentsSummary | null> {
  const input = normalizeDocument(payload);
  return withModuleTransaction("vehicles", async (database) => {
    const updated = await database.query(`UPDATE vehicle_documents SET document_type=$1,title=$2,notes=$3,updated_at=$4
      WHERE id=$5 AND vehicle_id=$6`, [input.documentType, input.title, input.notes, timestamp(), documentId, vehicleId]);
    return updated.rowCount ? summary(database, vehicleId) : null;
  });
}

export async function deleteVehicleDocument(vehicleId: number, documentId: number): Promise<boolean> {
  const existing = await queryModuleDatabase<{ storage_name: string }>("vehicles", "SELECT storage_name FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId]);
  const row = existing.rows[0];
  if (!row) return false;
  const deleted = await queryModuleDatabase("vehicles", "DELETE FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId]);
  if (deleted.rowCount) await unlink(storagePath(String(row.storage_name))).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") console.error("Could not delete vehicle document file:", error);
  });
  return Boolean(deleted.rowCount);
}

export async function getVehicleDocumentStorageNames(vehicleId: number): Promise<string[]> {
  const result = await queryModuleDatabase<{ storage_name: string }>(
    "vehicles",
    "SELECT storage_name FROM vehicle_documents WHERE vehicle_id=$1",
    [vehicleId]
  );
  return result.rows.map((row) => String(row.storage_name));
}

export async function deleteStoredVehicleDocumentFiles(storageNames: readonly string[]): Promise<void> {
  for (const storageName of storageNames) {
    await unlink(storagePath(storageName)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") console.error("Could not delete vehicle document file:", error);
    });
  }
}

export async function getVehicleDocumentFile(vehicleId: number, documentId: number): Promise<VehicleDocumentFile | null> {
  const result = await queryModuleDatabase("vehicles", "SELECT * FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId]);
  const row = result.rows[0];
  if (!row) return null;
  const bytes = await readFile(storagePath(String(row.storage_name)));
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== String(row.sha256) || bytes.length !== asNumber(row.size_bytes)) {
    throw new Error("Stored vehicle document failed integrity verification.");
  }
  return { document: rowToDocument(row), bytes };
}

export async function createVehicleVignette(vehicleId: number, payload: unknown): Promise<VehicleDocumentsSummary | null> {
  const input = normalizeVignette(payload);
  return withModuleTransaction("vehicles", async (database) => {
    if (!(await vehicleExists(database, vehicleId))) return null;
    if (!(await documentBelongsToVehicle(database, vehicleId, input.documentId))) {
      throw new ValidationError("document_id must reference a document belonging to this vehicle.");
    }
    const now = timestamp();
    await database.query(`INSERT INTO vehicle_vignettes
      (vehicle_id,country,region,vignette_type,registration_reference,valid_from,valid_until,cost_rappen,remind_on,document_id,notes,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)`, [
      vehicleId, input.country, input.region, input.vignetteType, input.registrationReference,
      input.validFrom, input.validUntil, input.costRappen, input.remindOn, input.documentId, input.notes, now
    ]);
    return summary(database, vehicleId);
  });
}

export async function updateVehicleVignette(vehicleId: number, vignetteId: number, payload: unknown): Promise<VehicleDocumentsSummary | null> {
  const input = normalizeVignette(payload);
  return withModuleTransaction("vehicles", async (database) => {
    if (!(await documentBelongsToVehicle(database, vehicleId, input.documentId))) {
      throw new ValidationError("document_id must reference a document belonging to this vehicle.");
    }
    const updated = await database.query(`UPDATE vehicle_vignettes SET
      country=$1,region=$2,vignette_type=$3,registration_reference=$4,valid_from=$5,valid_until=$6,
      cost_rappen=$7,remind_on=$8,document_id=$9,notes=$10,updated_at=$11 WHERE id=$12 AND vehicle_id=$13`, [
      input.country, input.region, input.vignetteType, input.registrationReference, input.validFrom,
      input.validUntil, input.costRappen, input.remindOn, input.documentId, input.notes,
      timestamp(), vignetteId, vehicleId
    ]);
    return updated.rowCount ? summary(database, vehicleId) : null;
  });
}

export async function deleteVehicleVignette(vehicleId: number, vignetteId: number): Promise<boolean> {
  const deleted = await queryModuleDatabase("vehicles", "DELETE FROM vehicle_vignettes WHERE id=$1 AND vehicle_id=$2", [vignetteId, vehicleId]);
  return Boolean(deleted.rowCount);
}
