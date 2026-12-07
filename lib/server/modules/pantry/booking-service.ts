import { randomUUID } from "node:crypto";
import type { PantryItem } from "@/lib/types";
import type { StockBooking, StockBookingAllocation, StockBookingConfirmation, StockBookingEvent, StockBookingKind, StockBookingLine, StockBookingOmission, StockBookingSource } from "@/lib/stock-bookings";
import { addQuantities, subtractQuantities, parseDecimalQuantity, convertQuantity, normalizeQuantityUnit, quantityDecimal, toBaseQuantity, exactQuantity, type ExactQuantity } from "@/lib/quantities";
import { ValidationError, PlanningConflictError } from "@/lib/server/errors";
import { assertHouseholdMutation, queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { expectedRevision, planningId, planningObject, planningText } from "@/lib/server/recipe-input";
import { planningDate } from "@/lib/server/recipe-meal-input";
import { assertStockBookingSource, bookingHash, positionFingerprint, type StockBookingSourceProof } from "@/lib/server/integrations/stock-booking-proofs";
import { createItem, fetchItems, fetchStandardItems, fetchZones } from "./service";
const query = (c: HouseholdContext, sql: string, args: readonly unknown[] = []) => queryHouseholdDatabase(c, "pantry", sql, args);
async function lock(c: HouseholdContext) { await query(c, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`monura:pantry:mutation:${c.householdId}`]); }
function positiveId(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647)
    throw new ValidationError("Choose an existing stock/catalog/zone ID.");
  return value;
}
function fingerprint(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    throw new ValidationError("Refresh and review the current source or stock position.");
  return value;
}
function decimal(value: unknown): string {
  try {
    return quantityDecimal(parseDecimalQuantity(value));
  }
  catch (error) {
    throw new ValidationError((error as Error).message);
  }
}
function lines(value: unknown, kind: StockBookingKind): StockBookingLine[] {
  if (!Array.isArray(value) || value.length > 100 || (kind === "purchase" && !value.length))
    throw new ValidationError("Confirm between 1 and 100 stock rows, or explicitly omit every cooking ingredient.");
  return value.map(row => {
    const r = planningObject(row, ["item_id", "expected_fingerprint", "new_position", "ingredient_id", "quantity", "unit"]);
    const quantity = decimal(r.quantity), unit = planningText(r.unit, "unit", 20, true);
    const ingredient_id = kind === "cooking" ? planningId(r.ingredient_id, "ingredient_id") : undefined;
    if (kind === "purchase" && "ingredient_id" in r)
      throw new ValidationError("A purchase does not accept recipe ingredient identities.");
    if (r.new_position !== undefined) {
      if (kind !== "purchase" || "item_id" in r || "expected_fingerprint" in r)
        throw new ValidationError("Choose an existing position or a new purchase lot.");
      const n = planningObject(r.new_position, ["standard_item_id", "reference_id", "zone_id", "best_before"]);
      return { quantity, unit, new_position: { standard_item_id: positiveId(n.standard_item_id), reference_id: planningId(n.reference_id, "reference_id"), zone_id: positiveId(n.zone_id), best_before: n.best_before === null ? null : planningDate(n.best_before) } };
    }
    return { quantity, unit, item_id: positiveId(r.item_id), expected_fingerprint: fingerprint(r.expected_fingerprint), ...(ingredient_id ? { ingredient_id } : {}) };
  });
}
function omissions(value: unknown, kind: StockBookingKind): StockBookingOmission[] {
  if (!Array.isArray(value) || value.length > 200 || (kind === "purchase" && value.length))
    throw new ValidationError("Review the skipped ingredient list.");
  const seen = new Set<string>();
  return value.map(value => {
    const row = planningObject(value, ["ingredient_id", "reason"]), ingredient_id = planningId(row.ingredient_id, "ingredient_id");
    if (seen.has(ingredient_id))
      throw new ValidationError("An ingredient may be omitted only once.");
    seen.add(ingredient_id);
    return { ingredient_id, reason: planningText(row.reason, "omission reason", 500, true) };
  }).sort((a, b) => a.ingredient_id.localeCompare(b.ingredient_id));
}
export function validateStockBookingConfirmation(kind: StockBookingKind, value: unknown): StockBookingConfirmation {
  const input = planningObject(value, ["operation_id", "source_id", "expected_source_fingerprint", "confirmed", "lines", "skipped", "reason"]);
  if (input.confirmed !== true)
    throw new ValidationError("Explicitly confirm the actual quantities and stock positions.");
  let source_id = planningText(input.source_id, "source_id", 64, true);
  if (kind === "purchase" && (!/^[1-9]\d{0,9}$/.test(source_id) || Number(source_id) > 2147483647))
    throw new ValidationError("Choose an available source.");
  if (kind === "cooking")
    source_id = planningId(source_id);
  return {
    operation_id: planningId(input.operation_id, "operation_id"), source_id, expected_source_fingerprint: fingerprint(input.expected_source_fingerprint), confirmed: true,
    lines: lines(input.lines, kind), skipped: omissions(input.skipped, kind), reason: planningText(input.reason ?? "", "reason", 500)
  };
}
export async function getStockBooking(c: HouseholdContext, id: string, beforeRevision?: unknown): Promise<StockBooking | null> {
  const before = beforeRevision === undefined ? null : expectedRevision(beforeRevision);
  const root = (await query(c, "SELECT id,source_snapshot FROM pantry_stock_bookings WHERE id=$1", [planningId(id)])).rows[0];
  if (!root)
    return null;
  const events = (await query(c, "SELECT receipt FROM pantry_stock_booking_events WHERE booking_id=$1 AND ($2::int IS NULL OR revision<$2) ORDER BY revision DESC LIMIT 100", [id, before])).rows.map(row => row.receipt as StockBookingEvent).reverse();
  const current = before === null ? events.at(-1) : (await query(c, "SELECT receipt FROM pantry_stock_booking_events WHERE booking_id=$1 ORDER BY revision DESC LIMIT 1", [id])).rows[0]?.receipt as StockBookingEvent | undefined;
  if (!current)
    throw new PlanningConflictError("Stock booking history is incomplete. Ask the operator to review it.");
  return { id: String(root.id), source: root.source_snapshot as StockBookingSource, events, current };
}
export async function fetchStockBookings(c: HouseholdContext): Promise<StockBooking[]> {
  const roots = (await query(c, `SELECT b.id,b.source_snapshot,e.receipt FROM pantry_stock_bookings b
    JOIN LATERAL (SELECT receipt FROM pantry_stock_booking_events WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1) e ON true
    ORDER BY b.created_at DESC,b.id LIMIT 50`)).rows;
  return roots.map(root => ({ id: String(root.id), source: root.source_snapshot as StockBookingSource, current: root.receipt as StockBookingEvent, events: [root.receipt as StockBookingEvent] }));
}
export async function stockBookingWorkspace(c: HouseholdContext) {
  await lock(c);
  return { items: (await fetchItems(c)).map(item => ({ ...item, fingerprint: positionFingerprint(item) })), catalog: await fetchStandardItems(c), zones: await fetchZones(c), bookings: await fetchStockBookings(c) };
}
async function replay(c: HouseholdContext, id: string, hash: string) {
  const event = (await query(c, "SELECT request_hash,receipt,booking_id FROM pantry_stock_booking_events WHERE id=$1", [id])).rows[0];
  if (!event)
    return null;
  if (event.request_hash !== hash)
    throw new PlanningConflictError("This operation ID was already used with different confirmation details. Keep the original retry or start a new correction.");
  return { booking: (await getStockBooking(c, String(event.booking_id)))!, event: event.receipt as StockBookingEvent, replayed: true };
}
export async function replayStockBooking(c: HouseholdContext, kind: StockBookingKind, value: unknown) {
  const input = validateStockBookingConfirmation(kind, value);
  await lock(c);
  return replay(c, input.operation_id, bookingHash({ kind, input }));
}
function converted(value: string, from: string, to: string): ExactQuantity {
  try {
    const amount = parseDecimalQuantity(value, { allowZero: true });
    const result = from.trim().toLowerCase() === to.trim().toLowerCase() ? amount : convertQuantity(amount, from, to);
    if (normalizeQuantityUnit(to))
      toBaseQuantity(result, to);
    quantityDecimal(result);
    return result;
  }
  catch (error) {
    throw new ValidationError((error as Error).message);
  }
}
async function apply(c: HouseholdContext, source: StockBookingSource, previous: StockBookingEvent | null, newLines: StockBookingLine[], skipped: StockBookingOmission[]) {
  const items = await fetchItems(c), catalog = await fetchStandardItems(c), zones = await fetchZones(c);
  const byId = new Map(items.map(item => [item.id, item]));
  const affected = new Set([...(previous?.allocations ?? []).map(row => row.itemId), ...newLines.flatMap(row => row.item_id ? [row.item_id] : [])]);
  if (affected.size)
    await query(c, "SELECT id FROM items WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE", [[...affected].sort((a, b) => a - b)]);
  const omitted = new Set(skipped.map(row => row.ingredient_id)), allocated = new Set(newLines.flatMap(row => row.ingredient_id ? [row.ingredient_id] : []));
  const ingredients = new Set(source.ingredients.map(row => row.id));
  if (source.kind === "cooking" && ([...ingredients].some(id => !omitted.has(id) && !allocated.has(id)) || [...omitted].some(id => !ingredients.has(id) || allocated.has(id)) || [...allocated].some(id => !ingredients.has(id)))) {
    throw new ValidationError("Allocate every saved ingredient or explicitly record why it was not taken from Pantry.");
  }
  for (const row of previous?.allocations ?? []) {
    const item = byId.get(row.itemId), definition = item?.standardItemId ? catalog.find(s => s.id === item.standardItemId) : null;
    if (!item || item.createdAt !== row.createdAt || item.standardItemId !== row.standardItemId || (definition?.referenceId ?? null) !== row.referenceId)
      throw new PlanningConflictError("An original stock position was deleted or reassigned. Review Pantry before correcting this booking.");
  }
  // Validate selected existing identities and quantity/unit hints before creating lots.
  for (const row of newLines) {
    if (row.item_id) {
      const item = byId.get(row.item_id);
      if (!item || positionFingerprint(item) !== row.expected_fingerprint)
        throw new PlanningConflictError("A selected stock position changed. Refresh stock and review the actual amounts.");
      converted(row.quantity, row.unit, item.unit);
      if (source.kind === "cooking") {
        const ingredient = source.ingredients.find(value => value.id === row.ingredient_id)!;
        const standard = catalog.find(value => value.id === item.standardItemId);
        if (!ingredient.standardItemId || !ingredient.referenceId || item.standardItemId !== ingredient.standardItemId || standard?.referenceId !== ingredient.referenceId)
          throw new ValidationError("Choose an explicitly linked catalog identity for this ingredient; names do not establish identity.");
        converted(row.quantity, row.unit, ingredient.unit);
      }
    }
    else {
      const n = row.new_position!, standard = catalog.find(value => value.id === n.standard_item_id), zone = zones.find(value => value.id === n.zone_id);
      if (!standard || standard.referenceId !== n.reference_id || !zone || zone.acceptanceMode === "freeform_only")
        throw new PlanningConflictError("Catalog identity or zone changed. Refresh and explicitly review the new lot.");
      converted(row.quantity, row.unit, standard.unit);
    }
  }
  const allocations: StockBookingAllocation[] = [];
  for (const row of newLines) {
    let item: PantryItem;
    if (row.item_id)
      item = byId.get(row.item_id)!;
    else {
      const n = row.new_position!, standard = catalog.find(value => value.id === n.standard_item_id)!, zone = zones.find(value => value.id === n.zone_id)!;
      item = await createItem(c, { name: standard.name, category: standard.category, standard_item_id: standard.id, storage_zone: zone.name, quantity: 0, unit: standard.unit, best_before: n.best_before });
      byId.set(item.id, item);
      affected.add(item.id);
    }
    allocations.push({
      itemId: item.id, createdAt: item.createdAt, standardItemId: item.standardItemId, referenceId: catalog.find(value => value.id === item.standardItemId)?.referenceId ?? null,
      name: item.name, zone: item.storageZone, bestBefore: item.bestBefore, quantity: quantityDecimal(converted(row.quantity, row.unit, item.unit)), unit: item.unit, ingredientId: row.ingredient_id ?? null
    });
  }
  const changes: StockBookingEvent["changes"] = [], sign = source.kind === "purchase" ? 1 : -1;
  for (const id of [...affected].sort((a, b) => a - b)) {
    const item = byId.get(id)!;
    let difference = exactQuantity(BigInt(0));
    for (const row of allocations.filter(row => row.itemId === id))
      difference = addQuantities(difference, converted(row.quantity, row.unit, item.unit));
    for (const row of previous?.allocations.filter(row => row.itemId === id) ?? [])
      difference = subtractQuantities(difference, converted(row.quantity, row.unit, item.unit));
    const current = converted(String(item.quantity), item.unit, item.unit), next = sign === 1 ? addQuantities(current, difference) : subtractQuantities(current, difference);
    if (next.numerator < BigInt(0))
      throw new PlanningConflictError(`Not enough stock in ${item.name} (${item.storageZone}). No quantities were changed.`);
    const after = quantityDecimal(next);
    converted(after, item.unit, item.unit);
    changes.push({ itemId: id, name: item.name, zone: item.storageZone, unit: item.unit, before: quantityDecimal(current), after });
  }
  for (const change of changes)
    await query(c, "UPDATE items SET quantity=$1,updated_at=$2 WHERE id=$3", [Number(change.after), new Date().toISOString(), change.itemId]);
  return { allocations, changes };
}
export async function confirmStockBooking(c: HouseholdContext, kind: StockBookingKind, value: unknown, proof: StockBookingSourceProof) {
  assertHouseholdMutation(c, "pantry");
  const input = validateStockBookingConfirmation(kind, value);
  await lock(c);
  const hash = bookingHash({ kind, input }), existing = await replay(c, input.operation_id, hash);
  if (existing)
    return existing;
  const source = assertStockBookingSource(c, kind, input.source_id, proof);
  if (source.fingerprint !== input.expected_source_fingerprint)
    throw new PlanningConflictError("The shopping item, meal or ingredient links changed. Refresh and review the source again.");
  if ((await query(c, "SELECT id FROM pantry_stock_bookings WHERE source_kind=$1 AND source_key=$2", [kind, source.key])).rows.length)
    throw new PlanningConflictError("This source occurrence is already booked. Open its history to correct or reverse it.");
  const id = randomUUID(), createdAt = new Date().toISOString();
  await query(c, "INSERT INTO pantry_stock_bookings(household_id,id,source_kind,source_key,source_snapshot,created_at) VALUES($1,$2,$3,$4,$5::jsonb,$6)", [c.householdId, id, kind, source.key, JSON.stringify(source), createdAt]);
  const effects = await apply(c, source, null, input.lines, input.skipped);
  const event: StockBookingEvent = { id: input.operation_id, bookingId: id, revision: 1, action: "post", kind, createdAt, actorId: c.identityId, reason: input.reason, ...effects, skipped: input.skipped };
  await saveEvent(c, event, hash);
  return { booking: (await getStockBooking(c, id))!, event, replayed: false };
}
async function saveEvent(c: HouseholdContext, event: StockBookingEvent, hash: string) {
  await query(c, "INSERT INTO pantry_stock_booking_events(household_id,id,booking_id,revision,action,request_hash,receipt,created_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)", [c.householdId, event.id, event.bookingId, event.revision, event.action, hash, JSON.stringify(event), event.createdAt]);
}
export async function correctStockBooking(c: HouseholdContext, id: string, value: unknown, reverse = false) {
  assertHouseholdMutation(c, "pantry");
  id = planningId(id);
  const payload = planningObject(value, reverse ? ["operation_id", "expected_revision", "confirmed", "reason"] : ["operation_id", "expected_revision", "confirmed", "reason", "lines", "skipped"]);
  if (payload.confirmed !== true)
    throw new ValidationError("Explicitly confirm this stock correction.");
  const operationId = planningId(payload.operation_id, "operation_id"), revision = expectedRevision(payload.expected_revision), reason = planningText(payload.reason, "correction reason", 500, true);
  await lock(c);
  const existing = await getStockBooking(c, id);
  if (!existing)
    return null;
  const newLines = reverse ? [] : lines(payload.lines, existing.source.kind), skipped = reverse ? [] : omissions(payload.skipped, existing.source.kind);
  const hash = bookingHash({ id, operationId, revision, reason, reverse, lines: newLines, skipped });
  const already = await replay(c, operationId, hash);
  if (already)
    return already;
  if (existing.current.revision !== revision)
    throw new PlanningConflictError("This booking changed. Refresh its history before correcting it.");
  // Reversal deliberately removes all allocations without claiming omitted ingredients.
  const effects = await apply(c, existing.source, existing.current, newLines, reverse ? existing.source.ingredients.map(row => ({ ingredient_id: row.id, reason })) : skipped);
  const event: StockBookingEvent = { id: operationId, bookingId: id, revision: revision + 1, action: reverse ? "reverse" : "correct", kind: existing.source.kind, createdAt: new Date().toISOString(), actorId: c.identityId, reason, ...effects, skipped };
  await saveEvent(c, event, hash);
  return { booking: (await getStockBooking(c, id))!, event, replayed: false };
}
