import type { HouseholdContext } from "@/lib/server/households/context";
import { vehiclesDatabase, queryVehiclesDatabase, withVehiclesTransaction, lockVehiclesHousehold } from "@/lib/server/modules/vehicles/database";
import { type DatabaseExecutor, type DatabaseRow } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { getVehicleDocumentFile } from "@/lib/server/modules/vehicles/document-service";
import { createVehicleEventInTransaction } from "@/lib/server/modules/vehicles/event-service";
import { extractVehicleOcrText, isVehicleOcrAdapterConfigured } from "@/lib/server/modules/vehicles/ocr-adapter";
import type { VehicleOcrDraft, VehicleOcrSummary, VehicleOcrTargetEventType } from "@/lib/types";

const TARGET_TYPES: VehicleOcrTargetEventType[] = ["service", "repair", "cleaning"];
const MAX_OCR_TEXT_LENGTH = 100_000;

type ParsedInvoice = {
  provider: string;
  occurredOn: string | null;
  odometerKm: number | null;
  description: string;
  items: Array<{ rawText: string; description: string; costRappen: number; confidence: number }>;
};

function asNumber(value: unknown): number { return typeof value === "number" ? value : Number(value); }
function timestamp(): string { return new Date().toISOString().replace(/\.\d{3}Z$/, "Z"); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("Request body must be a JSON object.");
  return value as Record<string, unknown>;
}
function onlyFields(body: Record<string, unknown>, fields: readonly string[]): void {
  const allowed = new Set(fields); const unexpected = Object.keys(body).filter((key) => !allowed.has(key)).sort();
  if (unexpected.length) throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
}
function text(value: unknown, name: string, max: number, required = false): string {
  const result = String(value ?? "").trim();
  if (required && !result) throw new ValidationError(`${name} is required.`);
  if (result.length > max) throw new ValidationError(`${name} must be at most ${max} characters.`);
  return result;
}
function positiveId(value: unknown, name: string): number {
  const result = Number(value); if (!Number.isSafeInteger(result) || result <= 0) throw new ValidationError(`${name} must be a positive integer.`); return result;
}
function targetType(value: unknown): VehicleOcrTargetEventType {
  const result = String(value ?? "").trim().toLowerCase() as VehicleOcrTargetEventType;
  if (!TARGET_TYPES.includes(result)) throw new ValidationError(`target_event_type must be one of: ${TARGET_TYPES.join(", ")}.`);
  return result;
}
function optionalDate(value: unknown): string | null {
  if (value == null || String(value).trim() === "") return null;
  const result = String(value).trim(); const parsed = new Date(`${result}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) throw new ValidationError("occurred_on must be a valid YYYY-MM-DD date.");
  return result;
}
function optionalKmToMeters(value: unknown): number | null {
  if (value == null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(raw)) throw new ValidationError("odometer_km must have at most three decimals.");
  const result = Math.round(Number(raw.replace(",", ".")) * 1000);
  if (!Number.isSafeInteger(result) || result < 0 || result > 2_000_000_000) throw new ValidationError("odometer_km is outside the supported range.");
  return result;
}
function moneyToRappen(value: unknown): number {
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw new ValidationError("item cost must be a non-negative CHF amount with at most two decimals.");
  const result = Math.round(Number(raw.replace(",", ".")) * 100);
  if (!Number.isSafeInteger(result) || result < 0 || result > 2_000_000_000) throw new ValidationError("item cost is outside the supported range.");
  return result;
}

function amountFromToken(token: string): number | null {
  let normalized = token.replace(/CHF|Fr\.?/gi, "").replace(/[’'\s]/g, "").trim();
  if (!normalized || normalized.startsWith("-")) return null;
  const comma = normalized.lastIndexOf(","); const dot = normalized.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : "."; const thousands = decimal === "," ? /\./g : /,/g;
    normalized = normalized.replace(thousands, "").replace(decimal, ".");
  } else if (comma >= 0) normalized = normalized.replace(",", ".");
  else if (dot >= 0 && normalized.length - dot - 1 !== 2) normalized = normalized.replace(/\./g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const rappen = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(rappen) && rappen <= 2_000_000_000 ? rappen : null;
}

function normalizedDate(raw: string): string | null {
  const iso = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const european = raw.match(/\b(\d{1,2})[.\/]([01]?\d)[.\/](\d{4})\b/);
  const value = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : european
    ? `${european[3]}-${String(european[2]).padStart(2, "0")}-${String(european[1]).padStart(2, "0")}` : null;
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

export function parseVehicleInvoiceText(rawText: string, sourceConfidence = 0.5): ParsedInvoice {
  const raw = text(rawText, "raw_text", MAX_OCR_TEXT_LENGTH, true);
  const lines = raw.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const confidence = Math.min(1, Math.max(0, sourceConfidence));
  const totalPattern = /\b(total|summe|gesamt|rechnungsbetrag|betrag|amount due|grand total)\b/i;
  const amountAtEnd = /((?:CHF\s*)?\d[\d'’ .]*(?:[.,]\d{2})\s*(?:CHF|Fr\.?)?)$/i;
  let invoiceTotal: number | null = null;
  const items: ParsedInvoice["items"] = [];
  for (const line of lines) {
    const amountMatch = line.match(amountAtEnd); if (!amountMatch) continue;
    const costRappen = amountFromToken(amountMatch[1]!); if (costRappen == null) continue;
    if (totalPattern.test(line)) { invoiceTotal = costRappen; continue; }
    const description = line.slice(0, amountMatch.index).replace(/[-–:]+$/, "").trim();
    if (description.length < 2 || normalizedDate(line)) continue;
    items.push({ rawText: line, description, costRappen, confidence });
  }
  const itemTotal = items.reduce((sum, item) => sum + item.costRappen, 0);
  if (invoiceTotal != null && invoiceTotal > itemTotal) {
    items.push({ rawText: "", description: itemTotal ? "Unallocated invoice amount" : "Invoice total", costRappen: invoiceTotal - itemTotal, confidence });
  }
  const occurredOn = lines.map(normalizedDate).find(Boolean) || null;
  const odometerMatch = raw.match(/\b(?:km(?:-stand)?|kilometer(?:stand)?)\s*[:\-]?\s*(\d[\d'’ .]*)\s*km?\b/i);
  const odometerDigits = odometerMatch?.[1]?.replace(/[’' .]/g, "") || "";
  const odometerKm = odometerDigits && Number.isSafeInteger(Number(odometerDigits)) ? Number(odometerDigits) : null;
  const provider = lines.find((line) => !normalizedDate(line) && !amountAtEnd.test(line) && !/rechnung|invoice|quittung|receipt/i.test(line))?.slice(0, 200) || "";
  return { provider, occurredOn, odometerKm, description: "OCR invoice review", items };
}

async function loadSummary(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number): Promise<VehicleOcrSummary | null> {
  const vehicle = await database.query("SELECT id FROM vehicles WHERE id=$1", [vehicleId]); if (!vehicle.rows[0]) return null;
  const result = await database.query(`SELECT d.*,vd.title AS document_title,i.id AS item_id,i.raw_text AS item_raw_text,
    i.description AS item_description,i.cost_rappen,i.confidence_milli AS item_confidence_milli
    FROM vehicle_ocr_drafts d JOIN vehicle_documents vd ON vd.id=d.document_id
    LEFT JOIN vehicle_ocr_draft_items i ON i.draft_id=d.id
    WHERE d.vehicle_id=$1 ORDER BY CASE WHEN d.status='draft' THEN 0 ELSE 1 END,d.created_at DESC,d.id DESC,i.id`, [vehicleId]);
  const drafts: VehicleOcrDraft[] = []; const byId = new Map<number, VehicleOcrDraft>();
  for (const row of result.rows) {
    const id = asNumber(row.id); let draft = byId.get(id);
    if (!draft) {
      draft = { id, vehicleId, documentId: asNumber(row.document_id), documentTitle: String(row.document_title),
        targetEventType: String(row.target_event_type) as VehicleOcrTargetEventType, rawText: String(row.raw_text),
        provider: String(row.provider), occurredOn: row.occurred_on == null ? null : String(row.occurred_on),
        odometerKm: row.odometer_meters == null ? null : asNumber(row.odometer_meters) / 1000,
        description: String(row.description), totalCostRappen: 0, confidence: asNumber(row.confidence_milli) / 1000,
        status: String(row.status) as VehicleOcrDraft["status"], confirmedEventId: row.confirmed_event_id == null ? null : asNumber(row.confirmed_event_id),
        items: [], createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
      drafts.push(draft); byId.set(id, draft);
    }
    if (row.item_id != null) {
      const costRappen = asNumber(row.cost_rappen); draft.totalCostRappen += costRappen;
      draft.items.push({ id: asNumber(row.item_id), rawText: String(row.item_raw_text), description: String(row.item_description), costRappen, confidence: asNumber(row.item_confidence_milli) / 1000 });
    }
  }
  return { vehicleId, adapterConfigured: isVehicleOcrAdapterConfigured(), drafts };
}

export async function getVehicleOcrDrafts(context: HouseholdContext, vehicleId: number): Promise<VehicleOcrSummary | null> {
  await lockVehiclesHousehold(context);
 return loadSummary(context, vehiclesDatabase(context), vehicleId); }

export async function createVehicleOcrDraft(context: HouseholdContext, vehicleId: number, payload: unknown): Promise<VehicleOcrSummary | null> {
  await lockVehiclesHousehold(context);

  const body = object(payload); onlyFields(body, ["document_id", "target_event_type", "raw_text"]);
  const documentId = positiveId(body.document_id, "document_id"); const eventType = targetType(body.target_event_type);
  let rawText = text(body.raw_text, "raw_text", MAX_OCR_TEXT_LENGTH);
  const file = await getVehicleDocumentFile(context, vehicleId, documentId); if (!file) return null;
  let confidence = 0.5;
  if (!rawText) { const extracted = await extractVehicleOcrText(context, file.document, file.bytes); rawText = extracted.text; confidence = extracted.confidence; }
  const parsed = parseVehicleInvoiceText(rawText, confidence); const now = timestamp();
  return withVehiclesTransaction(context, async (database) => {
    const existing = await database.query("SELECT id FROM vehicle_ocr_drafts WHERE vehicle_id=$1 AND document_id=$2 AND status='draft'", [vehicleId, documentId]);
    if (existing.rows[0]) throw new ValidationError("This document already has an unconfirmed OCR draft.");
    const inserted = await database.query<{ id: number }>(`INSERT INTO vehicle_ocr_drafts
      (vehicle_id,document_id,target_event_type,raw_text,provider,occurred_on,odometer_meters,description,confidence_milli,status,created_at,updated_at, household_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10,$10, $11) RETURNING id`,
      [vehicleId,documentId,eventType,rawText,parsed.provider,parsed.occurredOn,parsed.odometerKm == null ? null : parsed.odometerKm * 1000,parsed.description,Math.round(confidence * 1000),now, context.householdId]);
    const draftId = asNumber(inserted.rows[0]!.id);
    for (const item of parsed.items) await database.query(`INSERT INTO vehicle_ocr_draft_items
      (draft_id,raw_text,description,cost_rappen,confidence_milli, household_id) VALUES ($1,$2,$3,$4,$5, $6)`,
      [draftId,item.rawText,item.description,item.costRappen,Math.round(item.confidence * 1000), context.householdId]);
    return loadSummary(context, database, vehicleId);
  });
}

function normalizedReview(payload: unknown) {
  const body = object(payload); onlyFields(body, ["provider", "occurred_on", "odometer_km", "description", "items"]);
  const rawItems = body.items; if (!Array.isArray(rawItems) || rawItems.length > 100) throw new ValidationError("items must be an array with at most 100 entries.");
  const items = rawItems.map((raw) => { const item = object(raw); onlyFields(item, ["description", "cost"]); return { description: text(item.description, "item description", 2000, true), costRappen: moneyToRappen(item.cost) }; });
  return { provider: text(body.provider, "provider", 2000), occurredOn: optionalDate(body.occurred_on), odometerMeters: optionalKmToMeters(body.odometer_km), description: text(body.description, "description", 2000, true), items };
}

async function replaceReview(context: HouseholdContext, database: DatabaseExecutor, vehicleId: number, draftId: number, review: ReturnType<typeof normalizedReview>): Promise<boolean> {
  const updated = await database.query(`UPDATE vehicle_ocr_drafts SET provider=$1,occurred_on=$2,odometer_meters=$3,description=$4,updated_at=$5
    WHERE id=$6 AND vehicle_id=$7 AND status='draft'`, [review.provider,review.occurredOn,review.odometerMeters,review.description,timestamp(),draftId,vehicleId]);
  if (!updated.rowCount) return false;
  await database.query("DELETE FROM vehicle_ocr_draft_items WHERE draft_id=$1", [draftId]);
  for (const item of review.items) await database.query(`INSERT INTO vehicle_ocr_draft_items
    (draft_id,raw_text,description,cost_rappen,confidence_milli, household_id) VALUES ($1,$2,$2,$3,1000, $4)`, [draftId,item.description,item.costRappen, context.householdId]);
  return true;
}

export async function updateVehicleOcrDraft(context: HouseholdContext, vehicleId: number, draftId: number, payload: unknown): Promise<VehicleOcrSummary | null> {
  await lockVehiclesHousehold(context);

  const review = normalizedReview(payload);
  return withVehiclesTransaction(context, async (database) => (await replaceReview(context, database, vehicleId, draftId, review)) ? loadSummary(context, database, vehicleId) : null);
}

export async function confirmVehicleOcrDraft(context: HouseholdContext, vehicleId: number, draftId: number): Promise<VehicleOcrSummary | null> {
  await lockVehiclesHousehold(context);

  return withVehiclesTransaction(context, async (database) => {
    const draft = await database.query(`SELECT * FROM vehicle_ocr_drafts WHERE id=$1 AND vehicle_id=$2 AND status='draft'`, [draftId, vehicleId]);
    const row = draft.rows[0]; if (!row) return null;
    if (row.occurred_on == null) throw new ValidationError("Review and save occurred_on before confirming the OCR draft.");
    const items = await database.query("SELECT description,cost_rappen FROM vehicle_ocr_draft_items WHERE draft_id=$1 ORDER BY id", [draftId]);
    if (!items.rows.length) throw new ValidationError("Review and save at least one cost item before confirming the OCR draft.");
    const claimed = await database.query("UPDATE vehicle_ocr_drafts SET status='confirmed',updated_at=$1 WHERE id=$2 AND status='draft'", [timestamp(), draftId]);
    if (!claimed.rowCount) return null;
    const eventId = await createVehicleEventInTransaction(context, database, vehicleId, {
      event_type: row.target_event_type, occurred_on: row.occurred_on,
      odometer_km: row.odometer_meters == null ? "" : asNumber(row.odometer_meters) / 1000,
      provider: row.provider, description: row.description, document_id: row.document_id,
      ...(row.target_event_type === "cleaning" ? { cleaning_scope: "both" } : {}),
      items: items.rows.map((item: DatabaseRow) => ({ description: String(item.description), cost: (asNumber(item.cost_rappen) / 100).toFixed(2) }))
    });
    if (eventId == null) return null;
    await database.query("UPDATE vehicle_ocr_drafts SET confirmed_event_id=$1 WHERE id=$2", [eventId, draftId]);
    return loadSummary(context, database, vehicleId);
  });
}

export async function deleteVehicleOcrDraft(context: HouseholdContext, vehicleId: number, draftId: number): Promise<boolean> {
  await lockVehiclesHousehold(context);

  const result = await queryVehiclesDatabase(context, "DELETE FROM vehicle_ocr_drafts WHERE id=$1 AND vehicle_id=$2 AND status='draft'", [draftId, vehicleId]);
  return Boolean(result.rowCount);
}
