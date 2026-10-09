import type { HouseholdContext } from "@/lib/server/households/context";
import { queryVehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseExecutor, type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import type { VehicleTechnicalAttribute, VehicleTechnicalProfile } from "@/lib/types";

type TechnicalInput = {
  typeApprovalNumber: string;
  powerWatts: number | null;
  displacementCc: number | null;
  curbWeightGrams: number | null;
  grossWeightGrams: number | null;
  payloadGrams: number | null;
  towingCapacityGrams: number | null;
  seats: number | null;
  notes: string;
  attributes: Array<{ name: string; value: string; unit: string }>;
};

function asNumber(value: unknown): number { return typeof value === "number" ? value : Number(value); }
function timestamp(): string { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Request body must be a JSON object.");
  return value as Record<string, unknown>;
}
function text(value: unknown, name: string, maxLength: number, required = false): string {
  const result = String(value ?? "").trim();
  if (required && !result) throw new ValidationError(`${name} is required.`);
  if (result.length > maxLength) throw new ValidationError(`${name} must be at most ${maxLength} characters.`);
  return result;
}
function scaled(value: unknown, name: string, scale: number, max: number): number | null {
  if (value == null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError(`${name} must be a non-negative number with at most three decimals.`);
  const result = Math.round(Number(raw.replace(",", ".")) * scale);
  if (!Number.isSafeInteger(result) || result < 0 || result > max) throw new ValidationError(`${name} is outside the supported range.`);
  return result;
}
function integer(value: unknown, name: string, max: number): number | null {
  if (value == null || String(value).trim() === "") return null;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0 || result > max) throw new ValidationError(`${name} must be a whole number between 0 and ${max}.`);
  return result;
}

function normalize(payload: unknown): TechnicalInput {
  const body = object(payload);
  const allowed = new Set(["type_approval_number", "power_kw", "displacement_cc", "curb_weight_kg", "gross_weight_kg", "payload_kg", "towing_capacity_kg", "seats", "notes", "attributes"]);
  const unexpected = Object.keys(body).filter((key) => !allowed.has(key)).sort();
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  const rawAttributes = body.attributes ?? [];
  if (!Array.isArray(rawAttributes) || rawAttributes.length > 30) throw new ValidationError("attributes must be an array with at most 30 entries.");
  const attributes = rawAttributes.map((raw) => {
    const attribute = object(raw);
    const keys = Object.keys(attribute);
    if (keys.some((key) => !["name", "value", "unit"].includes(key))) throw new ValidationError("Technical attributes accept only name, value, and unit.");
    return {
      name: text(attribute.name, "attribute name", 80, true),
      value: text(attribute.value, "attribute value", 160, true),
      unit: text(attribute.unit, "attribute unit", 30)
    };
  });
  const names = attributes.map((attribute) => attribute.name.toLocaleLowerCase());
  if (new Set(names).size !== names.length) throw new ValidationError("Technical attribute names must be unique.");
  return {
    typeApprovalNumber: text(body.type_approval_number, "type_approval_number", 120),
    powerWatts: scaled(body.power_kw, "power_kw", 1000, 2_000_000_000),
    displacementCc: integer(body.displacement_cc, "displacement_cc", 100_000),
    curbWeightGrams: scaled(body.curb_weight_kg, "curb_weight_kg", 1000, 2_000_000_000),
    grossWeightGrams: scaled(body.gross_weight_kg, "gross_weight_kg", 1000, 2_000_000_000),
    payloadGrams: scaled(body.payload_kg, "payload_kg", 1000, 2_000_000_000),
    towingCapacityGrams: scaled(body.towing_capacity_kg, "towing_capacity_kg", 1000, 2_000_000_000),
    seats: integer(body.seats, "seats", 200),
    notes: text(body.notes, "notes", 2000),
    attributes
  };
}

function emptyProfile(vehicleId: number): VehicleTechnicalProfile {
  return { vehicleId, typeApprovalNumber: "", powerKw: null, displacementCc: null, curbWeightKg: null,
    grossWeightKg: null, payloadKg: null, towingCapacityKg: null, seats: null, notes: "",
    attributes: [], createdAt: null, updatedAt: null };
}

async function load(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number): Promise<VehicleTechnicalProfile | null> {
  const vehicle = await database.query("SELECT id FROM vehicles WHERE id=$1", [vehicleId]);
  if (!vehicle.rows[0]) return null;
  const [profileResult, attributeResult] = [await database.query("SELECT * FROM vehicle_technical_profiles WHERE vehicle_id=$1", [vehicleId]),
    await database.query("SELECT * FROM vehicle_technical_attributes WHERE vehicle_id=$1 ORDER BY LOWER(name), id", [vehicleId])] as const;
  const row = profileResult.rows[0];
  if (!row) return emptyProfile(vehicleId);
  const attributes: VehicleTechnicalAttribute[] = attributeResult.rows.map((attribute: DatabaseRow) => ({
    id: asNumber(attribute.id), name: String(attribute.name), value: String(attribute.value), unit: String(attribute.unit)
  }));
  return {
    vehicleId, typeApprovalNumber: String(row.type_approval_number),
    powerKw: row.power_watts == null ? null : asNumber(row.power_watts) / 1000,
    displacementCc: row.displacement_cc == null ? null : asNumber(row.displacement_cc),
    curbWeightKg: row.curb_weight_grams == null ? null : asNumber(row.curb_weight_grams) / 1000,
    grossWeightKg: row.gross_weight_grams == null ? null : asNumber(row.gross_weight_grams) / 1000,
    payloadKg: row.payload_grams == null ? null : asNumber(row.payload_grams) / 1000,
    towingCapacityKg: row.towing_capacity_grams == null ? null : asNumber(row.towing_capacity_grams) / 1000,
    seats: row.seats == null ? null : asNumber(row.seats), notes: String(row.notes), attributes,
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

export async function getVehicleTechnicalProfile(context: HouseholdContext, vehicleId: number): Promise<VehicleTechnicalProfile | null> {
  await lockVehiclesHousehold(context);

  return load(context, { query: (statement, params) => queryVehiclesDatabase(context, statement, params) }, vehicleId);
}

export async function updateVehicleTechnicalProfile(context: HouseholdContext, vehicleId: number, payload: unknown): Promise<VehicleTechnicalProfile | null> {
  await lockVehiclesHousehold(context);

  const input = normalize(payload);
  return withVehiclesTransaction(context, async (database) => {
    const vehicle = await database.query("SELECT id FROM vehicles WHERE id=$1", [vehicleId]);
    if (!vehicle.rows[0]) return null;
    const now = timestamp();
    await database.query(`INSERT INTO vehicle_technical_profiles
      (vehicle_id,type_approval_number,power_watts,displacement_cc,curb_weight_grams,gross_weight_grams,payload_grams,towing_capacity_grams,seats,notes,created_at,updated_at, household_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11, $12)
      ON CONFLICT (household_id, vehicle_id) DO UPDATE SET type_approval_number=EXCLUDED.type_approval_number,
      power_watts=EXCLUDED.power_watts,displacement_cc=EXCLUDED.displacement_cc,
      curb_weight_grams=EXCLUDED.curb_weight_grams,gross_weight_grams=EXCLUDED.gross_weight_grams,
      payload_grams=EXCLUDED.payload_grams,towing_capacity_grams=EXCLUDED.towing_capacity_grams,
      seats=EXCLUDED.seats,notes=EXCLUDED.notes,updated_at=EXCLUDED.updated_at`, [
      vehicleId, input.typeApprovalNumber, input.powerWatts, input.displacementCc, input.curbWeightGrams,
      input.grossWeightGrams, input.payloadGrams, input.towingCapacityGrams, input.seats, input.notes, now, context.householdId
    ]);
    await database.query("DELETE FROM vehicle_technical_attributes WHERE vehicle_id=$1", [vehicleId]);
    for (const attribute of input.attributes) await database.query(
      "INSERT INTO vehicle_technical_attributes (vehicle_id,name,value,unit,created_at,updated_at, household_id) VALUES ($1,$2,$3,$4,$5,$5, $6)",
      [vehicleId, attribute.name, attribute.value, attribute.unit, now, context.householdId]
    );
    await database.query("UPDATE vehicles SET updated_at=$1 WHERE id=$2", [now, vehicleId]);
    return load(context, database, vehicleId);
  });
}
