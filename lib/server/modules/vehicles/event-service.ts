import type { HouseholdContext } from "@/lib/server/households/context";
import { queryVehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseExecutor } from "@/lib/server/db";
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
function optionalDate(value: unknown, name: string): string | null {
  if (value == null || String(value).trim() === "") return null;
  const result = String(value).trim();
  const parsed = new Date(`${result}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new ValidationError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  return result;
}
function optionalId(value: unknown, name: string): number | null {
  if (value == null || String(value).trim() === "") return null;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) throw new ValidationError(`${name} must be a positive integer.`);
  return result;
}
function enumValue<T extends string>(value: unknown, name: string, values: readonly T[]): T {
  const result = String(value ?? "").toLowerCase() as T;
  if (!values.includes(result)) throw new ValidationError(`${name} must be one of: ${values.join(", ")}.`);
  return result;
}
function optionalKm(value: unknown, name = "odometer_km"): number | null {
  if (value == null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError(`${name} must have at most three decimals.`);
  const result = Math.round(Number(raw.replace(",", ".")) * 1000);
  if (!Number.isSafeInteger(result) || result < 0 || result > 2_000_000_000) throw new ValidationError(`${name} is outside the supported range.`);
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
  document_id: number | null; next_due_on: string | null; next_due_odometer_meters: number | null;
};

function normalize(payload: unknown): NormalizedEvent {
  const body = object(payload);
  const allowed = new Set(["event_type", "occurred_on", "odometer_km", "provider", "description", "modification_status", "cleaning_scope", "items", "document_id", "next_due_on", "next_due_odometer_km"]);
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
  const occurredOn = date(body.occurred_on);
  const odometerMeters = optionalKm(body.odometer_km);
  const nextDueOn = optionalDate(body.next_due_on, "next_due_on");
  const nextDueOdometerMeters = optionalKm(body.next_due_odometer_km, "next_due_odometer_km");
  if (eventType !== "service" && (nextDueOn != null || nextDueOdometerMeters != null)) {
    throw new ValidationError("Service due fields are only valid for service events.");
  }
  if (nextDueOn != null && nextDueOn < occurredOn) throw new ValidationError("next_due_on must not precede occurred_on.");
  if (nextDueOdometerMeters != null && odometerMeters != null && nextDueOdometerMeters < odometerMeters) {
    throw new ValidationError("next_due_odometer_km must not be below the service odometer.");
  }
  return {
    event_type: eventType,
    occurred_on: occurredOn,
    odometer_meters: odometerMeters,
    provider: text(body.provider, "provider"),
    description: text(body.description, "description", true),
    modification_status: eventType === "modification"
      ? enumValue(body.modification_status ?? "active", "modification_status", MODIFICATION_STATUSES) : null,
    cleaning_scope: eventType === "cleaning"
      ? enumValue(body.cleaning_scope ?? "both", "cleaning_scope", CLEANING_SCOPES) : null,
    items,
    document_id: optionalId(body.document_id, "document_id"),
    next_due_on: eventType === "service" ? nextDueOn : null,
    next_due_odometer_meters: eventType === "service" ? nextDueOdometerMeters : null
  };
}

async function vehicleExists(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number): Promise<boolean> {
  return Boolean((await database.query("SELECT 1 FROM vehicles WHERE id = $1", [vehicleId])).rows[0]);
}

async function summary(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number): Promise<VehicleEventSummary | null> {
  if (!(await vehicleExists(context, database, vehicleId))) return null;
  const result = await database.query(
    `SELECT e.*, i.id AS item_id, i.description AS item_description, i.cost_rappen AS item_cost_rappen,
       s.due_on, s.due_odometer_meters, ed.document_id, d.title AS document_title
     FROM vehicle_events e LEFT JOIN vehicle_event_items i ON i.event_id = e.id
     LEFT JOIN vehicle_service_schedules s ON s.event_id=e.id
     LEFT JOIN vehicle_event_documents ed ON ed.event_id=e.id
     LEFT JOIN vehicle_documents d ON d.id=ed.document_id
     WHERE e.vehicle_id = $1 ORDER BY e.occurred_on DESC, e.id DESC, i.id ASC`, [vehicleId]
  );
  const odometerResult = await database.query(`SELECT MAX(odometer_meters) AS current_odometer_meters FROM (
    SELECT odometer_meters FROM vehicle_mileage_entries WHERE vehicle_id=$1 AND odometer_meters IS NOT NULL
    UNION ALL SELECT odometer_meters FROM vehicle_energy_entries WHERE vehicle_id=$1 AND odometer_meters IS NOT NULL
  ) readings`, [vehicleId]);
  const currentOdometerMeters = odometerResult.rows[0]?.current_odometer_meters == null ? null : asNumber(odometerResult.rows[0].current_odometer_meters);
  const today = new Date().toISOString().slice(0, 10);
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
        totalCostRappen: 0,
        documentId: row.document_id == null ? null : asNumber(row.document_id),
        documentTitle: row.document_title == null ? null : String(row.document_title),
        nextDueOn: row.due_on == null ? null : String(row.due_on),
        nextDueOdometerKm: row.due_odometer_meters == null ? null : asNumber(row.due_odometer_meters) / 1000,
        serviceDue: Boolean(
          (row.due_on != null && String(row.due_on) <= today) ||
          (row.due_odometer_meters != null && currentOdometerMeters != null && currentOdometerMeters >= asNumber(row.due_odometer_meters))
        ),
        items: [], createdAt: String(row.created_at), updatedAt: String(row.updated_at)
      };
      byId.set(id, entry); entries.push(entry);
    }
    if (row.item_id != null) {
      const costRappen = asNumber(row.item_cost_rappen);
      entry.items.push({ id: asNumber(row.item_id), description: String(row.item_description), costRappen });
      entry.totalCostRappen += costRappen;
    }
  }
  const latestService = entries.find((entry) => entry.eventType === "service") || null;
  return { vehicleId, totalCostRappen: entries.reduce((sum, entry) => sum + entry.totalCostRappen, 0), latestService, serviceReminderDue: latestService?.serviceDue || false, entries };
}

async function validateDocument(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number, documentId: number | null): Promise<void> {
  if (documentId == null) return;
  const document = await database.query("SELECT id FROM vehicle_documents WHERE id=$1 AND vehicle_id=$2", [documentId, vehicleId]);
  if (!document.rows[0]) throw new ValidationError("document_id must reference a document belonging to this vehicle.");
}

async function saveEventDetails(context: HouseholdContext, database: DatabaseExecutor, eventId: number, event: NormalizedEvent): Promise<void> {
  if (event.next_due_on != null || event.next_due_odometer_meters != null) await database.query(
    "INSERT INTO vehicle_service_schedules (event_id,due_on,due_odometer_meters, household_id) VALUES ($1,$2,$3, $4)",
    [eventId, event.next_due_on, event.next_due_odometer_meters, context.householdId]
  );
  if (event.document_id != null) await database.query(
    "INSERT INTO vehicle_event_documents (event_id,document_id, household_id) VALUES ($1,$2, $3)", [eventId, event.document_id, context.householdId]
  );
}

export async function getVehicleEvents(context: HouseholdContext, vehicleId: number): Promise<VehicleEventSummary | null> {
  await lockVehiclesHousehold(context);

  return summary(context, { query: (query, params) => queryVehiclesDatabase(context, query, params) }, vehicleId);
}

export async function createVehicleEvent(context: HouseholdContext, vehicleId: number, payload: unknown): Promise<VehicleEventSummary | null> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (database) => {
    const eventId = await createVehicleEventInTransaction(context, database, vehicleId, payload);
    if (eventId == null) return null;
    return summary(context, database, vehicleId);
  });
}

export async function createVehicleEventInTransaction(context: HouseholdContext,
  database: DatabaseExecutor,
  vehicleId: number,
  payload: unknown
): Promise<number | null> {
  await lockVehiclesHousehold(context);

  const event = normalize(payload);
  if (!(await vehicleExists(context, database, vehicleId))) return null;
  await validateDocument(context, database, vehicleId, event.document_id);
  const now = timestamp();
  const inserted = await database.query<{ id: number }>(
    `INSERT INTO vehicle_events (vehicle_id,event_type,occurred_on,odometer_meters,provider,description,modification_status,cleaning_scope,created_at,updated_at, household_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9, $10) RETURNING id`,
    [vehicleId,event.event_type,event.occurred_on,event.odometer_meters,event.provider,event.description,event.modification_status,event.cleaning_scope,now, context.householdId]
  );
  const eventId = asNumber(inserted.rows[0]!.id);
  for (const item of event.items) await database.query(
    "INSERT INTO vehicle_event_items (event_id,description,cost_rappen, household_id) VALUES ($1,$2,$3, $4)",
    [eventId,item.description,item.cost_rappen, context.householdId]
  );
  await saveEventDetails(context, database, eventId, event);
  await database.query("UPDATE vehicles SET updated_at = $1 WHERE id = $2", [now, vehicleId]);
  return eventId;
}

export async function updateVehicleEvent(context: HouseholdContext, vehicleId: number, eventId: number, payload: unknown): Promise<VehicleEventSummary | null> {
  await lockVehiclesHousehold(context);

  const event = normalize(payload);
  return withVehiclesTransaction(context, async (database) => {
    await validateDocument(context, database, vehicleId, event.document_id);
    const now = timestamp();
    const updated = await database.query(
      `UPDATE vehicle_events SET event_type=$1,occurred_on=$2,odometer_meters=$3,provider=$4,description=$5,modification_status=$6,cleaning_scope=$7,updated_at=$8
       WHERE id=$9 AND vehicle_id=$10`,
      [event.event_type,event.occurred_on,event.odometer_meters,event.provider,event.description,event.modification_status,event.cleaning_scope,now,eventId,vehicleId]
    );
    if (!(updated.rowCount || 0)) return null;
    await database.query("DELETE FROM vehicle_event_items WHERE event_id = $1", [eventId]);
    await database.query("DELETE FROM vehicle_service_schedules WHERE event_id = $1", [eventId]);
    await database.query("DELETE FROM vehicle_event_documents WHERE event_id = $1", [eventId]);
    for (const item of event.items) await database.query(
      "INSERT INTO vehicle_event_items (event_id,description,cost_rappen, household_id) VALUES ($1,$2,$3, $4)", [eventId,item.description,item.cost_rappen, context.householdId]
    );
    await saveEventDetails(context, database, eventId, event);
    await database.query("UPDATE vehicles SET updated_at = $1 WHERE id = $2", [now, vehicleId]);
    return summary(context, database, vehicleId);
  });
}

export async function deleteVehicleEvent(context: HouseholdContext, vehicleId: number, eventId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (database) => {
    const deleted = await database.query("DELETE FROM vehicle_events WHERE id=$1 AND vehicle_id=$2", [eventId,vehicleId]);
    if (deleted.rowCount) await database.query("UPDATE vehicles SET updated_at=$1 WHERE id=$2", [timestamp(),vehicleId]);
    return Boolean(deleted.rowCount);
  });
}
