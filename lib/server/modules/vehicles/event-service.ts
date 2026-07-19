import { queryModuleDatabase, withModuleTransaction, type DatabaseExecutor, type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import type { VehicleCleaningScope, VehicleEvent, VehicleEventSummary, VehicleEventType, VehicleModificationStatus } from "@/lib/types";

const TYPES: VehicleEventType[] = ["service", "repair", "cleaning", "modification", "insurance"];
const MODIFICATION_STATUSES: VehicleModificationStatus[] = ["active", "replaced", "reverted"];
const CLEANING_SCOPES: VehicleCleaningScope[] = ["interior", "exterior", "both"];

function asNumber(value: unknown): number { return typeof value === "number" ? value : Number(value); }
function timestamp(): string { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Request body must be a JSON object.");
  return value as Record<string, unknown>;
}
function text(value: unknown, name: string, required = false): string {
  const result = String(value ?? "").trim();
  if (required && !result) throw new ValidationError(`${name} is required.`);
  if (result.length > 2000) throw new ValidationError(`${name} must be at most 2000 characters.`);
  return result;
}
function date(value: unknown): string {
  const result = String(value ?? "").trim();
  const parsed = new Date(`${result}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new ValidationError("occurred_on must be a valid YYYY-MM-DD date.");
  }
  return result;
}
function enumValue<T extends string>(value: unknown, name: string, values: readonly T[]): T {
  const result = String(value ?? "").toLowerCase() as T;
  if (!values.includes(result)) throw new ValidationError(`${name} must be one of: ${values.join(", ")}.`);
  return result;
}
function optionalKm(value: unknown): number | null {
  if (value == null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError("odometer_km must have at most three decimals.");
  const result = Math.round(Number(raw.replace(",", ".")) * 1000);
  if (!Number.isSafeInteger(result) || result < 0 || result > 2_000_000_000) throw new ValidationError("odometer_km is outside the supported range.");
  return result;
}
function money(value: unknown): number {
  const raw = String(value ?? "0").trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw new ValidationError("item cost must be a non-negative CHF amount with at most two decimals.");
  const result = Math.round(Number(raw.replace(",", ".")) * 100);
  if (!Number.isSafeInteger(result) || result < 0 || result > 2_000_000_000) throw new ValidationError("item cost is outside the supported range.");
  return result;
}

type NormalizedEvent = {
  event_type: VehicleEventType; occurred_on: string; odometer_meters: number | null;
  provider: string; description: string; modification_status: VehicleModificationStatus | null;
  cleaning_scope: VehicleCleaningScope | null; items: Array<{ description: string; cost_rappen: number }>;
};

function normalize(payload: unknown): NormalizedEvent {
  const body = object(payload);
  const allowed = new Set(["event_type", "occurred_on", "odometer_km", "provider", "description", "modification_status", "cleaning_scope", "items"]);
  const unexpected = Object.keys(body).filter((key) => !allowed.has(key));
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  const eventType = enumValue(body.event_type, "event_type", TYPES);
  const rawItems = body.items ?? [];
  if (!Array.isArray(rawItems) || rawItems.length > 100) throw new ValidationError("items must be an array with at most 100 entries.");
  const items = rawItems.map((raw) => {
    const item = object(raw);
    const keys = Object.keys(item);
    if (keys.some((key) => key !== "description" && key !== "cost")) throw new ValidationError("Event items accept only description and cost.");
    return { description: text(item.description, "item description", true), cost_rappen: money(item.cost) };
  });
  return {
    event_type: eventType,
    occurred_on: date(body.occurred_on),
    odometer_meters: optionalKm(body.odometer_km),
    provider: text(body.provider, "provider"),
    description: text(body.description, "description", true),
    modification_status: eventType === "modification"
      ? enumValue(body.modification_status ?? "active", "modification_status", MODIFICATION_STATUSES) : null,
    cleaning_scope: eventType === "cleaning"
      ? enumValue(body.cleaning_scope ?? "both", "cleaning_scope", CLEANING_SCOPES) : null,
    items
  };
}

async function vehicleExists(database: DatabaseExecutor, vehicleId: number): Promise<boolean> {
  return Boolean((await database.query("SELECT 1 FROM vehicles WHERE id = $1", [vehicleId])).rows[0]);
}

async function summary(database: DatabaseExecutor, vehicleId: number): Promise<VehicleEventSummary | null> {
  if (!(await vehicleExists(database, vehicleId))) return null;
  const result = await database.query(
    `SELECT e.*, i.id AS item_id, i.description AS item_description, i.cost_rappen AS item_cost_rappen
     FROM vehicle_events e LEFT JOIN vehicle_event_items i ON i.event_id = e.id
     WHERE e.vehicle_id = $1 ORDER BY e.occurred_on DESC, e.id DESC, i.id ASC`, [vehicleId]
  );
  const entries: VehicleEvent[] = [];
  const byId = new Map<number, VehicleEvent>();
  for (const row of result.rows) {
    const id = asNumber(row.id);
    let entry = byId.get(id);
    if (!entry) {
      entry = {
        id, vehicleId, eventType: String(row.event_type) as VehicleEventType,
        occurredOn: String(row.occurred_on), odometerKm: row.odometer_meters == null ? null : asNumber(row.odometer_meters) / 1000,
        provider: String(row.provider), description: String(row.description),
        modificationStatus: row.modification_status == null ? null : String(row.modification_status) as VehicleModificationStatus,
        cleaningScope: row.cleaning_scope == null ? null : String(row.cleaning_scope) as VehicleCleaningScope,
        totalCostRappen: 0, items: [], createdAt: String(row.created_at), updatedAt: String(row.updated_at)
      };
      byId.set(id, entry); entries.push(entry);
    }
    if (row.item_id != null) {
      const costRappen = asNumber(row.item_cost_rappen);
      entry.items.push({ id: asNumber(row.item_id), description: String(row.item_description), costRappen });
      entry.totalCostRappen += costRappen;
    }
  }
  return { vehicleId, totalCostRappen: entries.reduce((sum, entry) => sum + entry.totalCostRappen, 0), entries };
}

export async function getVehicleEvents(vehicleId: number): Promise<VehicleEventSummary | null> {
  return summary({ query: (query, params) => queryModuleDatabase("vehicles", query, params) }, vehicleId);
}

export async function createVehicleEvent(vehicleId: number, payload: unknown): Promise<VehicleEventSummary | null> {
  const event = normalize(payload);
  return withModuleTransaction("vehicles", async (database) => {
    if (!(await vehicleExists(database, vehicleId))) return null;
    const now = timestamp();
    const inserted = await database.query<{ id: number }>(
      `INSERT INTO vehicle_events (vehicle_id,event_type,occurred_on,odometer_meters,provider,description,modification_status,cleaning_scope,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
      [vehicleId,event.event_type,event.occurred_on,event.odometer_meters,event.provider,event.description,event.modification_status,event.cleaning_scope,now]
    );
    const eventId = asNumber(inserted.rows[0]!.id);
    for (const item of event.items) await database.query(
      "INSERT INTO vehicle_event_items (event_id,description,cost_rappen) VALUES ($1,$2,$3)",
      [eventId,item.description,item.cost_rappen]
    );
    await database.query("UPDATE vehicles SET updated_at = $1 WHERE id = $2", [now, vehicleId]);
    return summary(database, vehicleId);
  });
}

export async function updateVehicleEvent(vehicleId: number, eventId: number, payload: unknown): Promise<VehicleEventSummary | null> {
  const event = normalize(payload);
  return withModuleTransaction("vehicles", async (database) => {
    const now = timestamp();
    const updated = await database.query(
      `UPDATE vehicle_events SET event_type=$1,occurred_on=$2,odometer_meters=$3,provider=$4,description=$5,modification_status=$6,cleaning_scope=$7,updated_at=$8
       WHERE id=$9 AND vehicle_id=$10`,
      [event.event_type,event.occurred_on,event.odometer_meters,event.provider,event.description,event.modification_status,event.cleaning_scope,now,eventId,vehicleId]
    );
    if (!(updated.rowCount || 0)) return null;
    await database.query("DELETE FROM vehicle_event_items WHERE event_id = $1", [eventId]);
    for (const item of event.items) await database.query(
      "INSERT INTO vehicle_event_items (event_id,description,cost_rappen) VALUES ($1,$2,$3)", [eventId,item.description,item.cost_rappen]
    );
    await database.query("UPDATE vehicles SET updated_at = $1 WHERE id = $2", [now, vehicleId]);
    return summary(database, vehicleId);
  });
}

export async function deleteVehicleEvent(vehicleId: number, eventId: number): Promise<boolean> {
  return withModuleTransaction("vehicles", async (database) => {
    const deleted = await database.query("DELETE FROM vehicle_events WHERE id=$1 AND vehicle_id=$2", [eventId,vehicleId]);
    if (deleted.rowCount) await database.query("UPDATE vehicles SET updated_at=$1 WHERE id=$2", [timestamp(),vehicleId]);
    return Boolean(deleted.rowCount);
  });
}
