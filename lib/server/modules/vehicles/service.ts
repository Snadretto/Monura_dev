import type { HouseholdContext } from "@/lib/server/households/context";
import { queryVehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import {
  deleteStoredVehicleDocumentFiles,
  getVehicleDocumentStorageNames
} from "@/lib/server/modules/vehicles/document-service";
import type {
  Vehicle,
  VehicleEnergyType,
  VehicleOwnershipType,
  VehicleType
} from "@/lib/types";

const VEHICLE_TYPES: VehicleType[] = [
  "car",
  "motorcycle",
  "bicycle",
  "motorhome",
  "expedition_vehicle",
  "caravan",
  "trailer"
];

const OWNERSHIP_TYPES: VehicleOwnershipType[] = ["owned", "leased"];

const ENERGY_TYPES: VehicleEnergyType[] = [
  "petrol",
  "diesel",
  "electric",
  "hybrid",
  "plug_in_hybrid",
  "lpg",
  "cng",
  "hydrogen",
  "human",
  "none",
  "other"
];

type VehiclePayload = {
  name: string;
  vehicle_type: VehicleType;
  manufacturer: string;
  model: string;
  variant: string;
  model_year: number | null;
  vin: string;
  registration_number: string;
  ownership_type: VehicleOwnershipType;
  acquisition_date: string | null;
  acquisition_odometer_km: number | null;
  acquisition_cost_rappen: number;
  energy_type: VehicleEnergyType;
  notes: string;
};

function currentTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function requireObjectPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return payload as Record<string, unknown>;
}

function cleanText(
  value: unknown,
  fieldName: string,
  options: { required?: boolean; maxLength?: number } = {}
): string {
  const text = String(value ?? "").trim();
  if (options.required && !text) {
    throw new ValidationError(`${fieldName} is required.`);
  }
  const maxLength = options.maxLength ?? 120;
  if (text.length > maxLength) {
    throw new ValidationError(`${fieldName} must be at most ${maxLength} characters.`);
  }
  return text;
}

function parseEnum<T extends string>(
  value: unknown,
  fieldName: string,
  values: readonly T[]
): T {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!values.includes(normalized as T)) {
    throw new ValidationError(`${fieldName} must be one of: ${values.join(", ")}.`);
  }
  return normalized as T;
}

function parseOptionalInteger(
  value: unknown,
  fieldName: string,
  options: { min: number; max: number }
): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < options.min || parsed > options.max) {
    throw new ValidationError(
      `${fieldName} must be a whole number between ${options.min} and ${options.max}.`
    );
  }
  return parsed;
}

function parseOptionalDate(value: unknown, fieldName: string): string | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const normalized = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new ValidationError(`${fieldName} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new ValidationError(`${fieldName} must be a valid date.`);
  }
  return normalized;
}

function parseMoneyToRappen(value: unknown, fieldName: string): number {
  if (value === null || value === undefined || String(value).trim() === "") return 0;
  const normalized = typeof value === "string" ? value.trim().replace(",", ".") : value;
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0 || !/^\d+(?:[.,]\d{1,2})?$/.test(String(value).trim())) {
    throw new ValidationError(`${fieldName} must be a non-negative CHF amount with at most two decimals.`);
  }
  return Math.round(amount * 100);
}

function normalizeVehiclePayload(
  payload: Record<string, unknown>,
  partial = false
): Partial<VehiclePayload> {
  const allowedFields = new Set([
    "name",
    "vehicle_type",
    "manufacturer",
    "model",
    "variant",
    "model_year",
    "vin",
    "registration_number",
    "ownership_type",
    "acquisition_date",
    "acquisition_odometer_km",
    "acquisition_cost",
    "energy_type",
    "notes"
  ]);
  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  const normalized: Partial<VehiclePayload> = {};
  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", { required: true, maxLength: 120 });
  }
  if (!partial || "vehicle_type" in payload) {
    normalized.vehicle_type = parseEnum(payload.vehicle_type, "vehicle_type", VEHICLE_TYPES);
  }
  for (const [field, maxLength] of [
    ["manufacturer", 120],
    ["model", 120],
    ["variant", 120],
    ["vin", 80],
    ["registration_number", 40],
    ["notes", 2000]
  ] as const) {
    if (!partial || field in payload) {
      normalized[field] = cleanText(payload[field], field, { maxLength });
    }
  }
  if (!partial || "model_year" in payload) {
    normalized.model_year = parseOptionalInteger(payload.model_year, "model_year", {
      min: 1886,
      max: new Date().getUTCFullYear() + 2
    });
  }
  if (!partial || "ownership_type" in payload) {
    normalized.ownership_type = parseEnum(
      payload.ownership_type ?? "owned",
      "ownership_type",
      OWNERSHIP_TYPES
    );
  }
  if (!partial || "acquisition_date" in payload) {
    normalized.acquisition_date = parseOptionalDate(payload.acquisition_date, "acquisition_date");
  }
  if (!partial || "acquisition_odometer_km" in payload) {
    normalized.acquisition_odometer_km = parseOptionalInteger(
      payload.acquisition_odometer_km,
      "acquisition_odometer_km",
      { min: 0, max: 100_000_000 }
    );
  }
  if (!partial || "acquisition_cost" in payload) {
    normalized.acquisition_cost_rappen = parseMoneyToRappen(
      payload.acquisition_cost,
      "acquisition_cost"
    );
  }
  if (!partial || "energy_type" in payload) {
    normalized.energy_type = parseEnum(
      payload.energy_type ?? "none",
      "energy_type",
      ENERGY_TYPES
    );
  }
  return normalized;
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function rowToVehicle(row: DatabaseRow): Vehicle {
  return {
    id: asNumber(row.id),
    name: String(row.name),
    vehicleType: String(row.vehicle_type) as VehicleType,
    manufacturer: String(row.manufacturer),
    model: String(row.model),
    variant: String(row.variant),
    modelYear: row.model_year == null ? null : asNumber(row.model_year),
    vin: String(row.vin),
    registrationNumber: String(row.registration_number),
    ownershipType: String(row.ownership_type) as VehicleOwnershipType,
    acquisitionDate: row.acquisition_date == null ? null : String(row.acquisition_date),
    acquisitionOdometerKm:
      row.acquisition_odometer_km == null ? null : asNumber(row.acquisition_odometer_km),
    acquisitionCostRappen: asNumber(row.acquisition_cost_rappen),
    energyType: String(row.energy_type) as VehicleEnergyType,
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function buildAssignments(columns: string[]): string {
  return columns.map((column, index) => `${column} = $${index + 1}`).join(", ");
}

export async function fetchVehicles(context: HouseholdContext): Promise<Vehicle[]> {
  await lockVehiclesHousehold(context);

  const result = await queryVehiclesDatabase(context,
    "SELECT * FROM vehicles ORDER BY updated_at DESC, LOWER(name) ASC"
  );
  return result.rows.map(rowToVehicle);
}

export async function getVehicle(context: HouseholdContext, vehicleId: number): Promise<Vehicle | null> {
  await lockVehiclesHousehold(context);

  const result = await queryVehiclesDatabase(context, "SELECT * FROM vehicles WHERE id = $1", [vehicleId]);
  return result.rows[0] ? rowToVehicle(result.rows[0]) : null;
}

export async function createVehicle(context: HouseholdContext, payload: unknown): Promise<Vehicle> {
  await lockVehiclesHousehold(context);

  const vehicle = normalizeVehiclePayload(requireObjectPayload(payload)) as VehiclePayload;
  const now = currentTimestamp();
  const created = await withVehiclesTransaction(context, (connection) =>
    connection.query(
      `INSERT INTO vehicles
         (name, vehicle_type, manufacturer, model, variant, model_year, vin,
          registration_number, ownership_type, acquisition_date, acquisition_odometer_km,
          acquisition_cost_rappen, energy_type, notes, created_at, updated_at, household_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15, $16)
       RETURNING *`,
      [
        vehicle.name,
        vehicle.vehicle_type,
        vehicle.manufacturer,
        vehicle.model,
        vehicle.variant,
        vehicle.model_year,
        vehicle.vin,
        vehicle.registration_number,
        vehicle.ownership_type,
        vehicle.acquisition_date,
        vehicle.acquisition_odometer_km,
        vehicle.acquisition_cost_rappen,
        vehicle.energy_type,
        vehicle.notes,
        now, context.householdId
      ]
    )
  );
  const row = created.rows[0];
  if (!row) throw new Error("Failed to load the created vehicle.");
  return rowToVehicle(row);
}

export async function updateVehicle(context: HouseholdContext, vehicleId: number, payload: unknown): Promise<Vehicle | null> {
  await lockVehiclesHousehold(context);

  const updates = normalizeVehiclePayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) throw new ValidationError("Provide at least one field to update.");

  const nextUpdates = { ...updates, updated_at: currentTimestamp() };
  const nextColumns = Object.keys(nextUpdates);
  const updated = await withVehiclesTransaction(context, async (connection) => {
    if (updates.ownership_type === "owned") {
      const lease = await connection.query("SELECT id FROM vehicle_leases WHERE vehicle_id = $1", [vehicleId]);
      if (lease.rows[0]) {
        throw new ValidationError("Delete the lease contract before changing ownership_type to owned.");
      }
    }
    return connection.query(
      `UPDATE vehicles SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [
        ...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]),
        vehicleId
      ]
    );
  });
  return updated.rows[0] ? rowToVehicle(updated.rows[0]) : null;
}

export async function deleteVehicle(context: HouseholdContext, vehicleId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  const storageNames = await getVehicleDocumentStorageNames(context, vehicleId);
  await deleteStoredVehicleDocumentFiles(context, storageNames);
  const deleted = await withVehiclesTransaction(context, (connection) =>
    connection.query("DELETE FROM vehicles WHERE id = $1", [vehicleId])
  );
  return (deleted.rowCount || 0) > 0;
}

export {
  createVehicleEnergyEntry,
  createVehicleMileageEntry,
  deleteVehicleEnergyEntry,
  deleteVehicleMileageEntry,
  getVehicleEnergy,
  getVehicleMileage,
  getVehicleMileageAnalysis,
  updateVehicleEnergyEntry,
  updateVehicleMileageEntry
} from "@/lib/server/modules/vehicles/activity-service";

export {
  createVehicleEvent,
  deleteVehicleEvent,
  getVehicleEvents,
  updateVehicleEvent
} from "@/lib/server/modules/vehicles/event-service";

export { getVehicleCostSummary, getVehicleFleetSummary } from "@/lib/server/modules/vehicles/cost-service";
export { deleteVehicleLease, getVehicleLease, upsertVehicleLease } from "@/lib/server/modules/vehicles/lease-service";
export { getVehicleTechnicalProfile, updateVehicleTechnicalProfile } from "@/lib/server/modules/vehicles/technical-service";
export {
  confirmVehicleOcrDraft,
  createVehicleOcrDraft,
  deleteVehicleOcrDraft,
  getVehicleOcrDrafts,
  updateVehicleOcrDraft
} from "@/lib/server/modules/vehicles/ocr-service";

export { createVehicleTireSet, deleteVehicleTireSet, getVehicleTires, mountVehicleTireSet, removeVehicleTireSet, updateVehicleTireSet } from "@/lib/server/modules/vehicles/tire-service";
export {
  createVehicleDocument,
  createVehicleVignette,
  deleteVehicleDocument,
  deleteVehicleVignette,
  getVehicleDocumentFile,
  getVehicleDocuments,
  updateVehicleDocument,
  updateVehicleVignette
} from "@/lib/server/modules/vehicles/document-service";
