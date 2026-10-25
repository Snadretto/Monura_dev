import {
  ALLOWED_CATEGORIES,
  EXPIRY_WARNING_DAYS,
  MAX_NOTE_LENGTH,
  MAX_ZONE_DETAILS_LENGTH,
  MAX_ZONE_FLOOR_LENGTH,
  MAX_ZONE_NAME_LENGTH,
  MAX_ZONE_ROOM_LENGTH
} from "@/lib/server/config";
import {
  type DatabaseExecutor,
  type DatabaseQueryResult,
  type DatabaseRow,
} from "@/lib/server/db";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { ValidationError } from "@/lib/server/errors";
import type {
  OverviewPayload,
  PantryItem,
  PantryStandardItem,
  Zone,
  ZoneAcceptanceMode
} from "@/lib/types";
import { convertPantryQuantity, normalizePantryUnit, roundPantryQuantity } from "@/lib/pantry-units";
import { normalizeQuantityUnit, parseDecimalQuantity, QuantityError, toBaseQuantity } from "@/lib/quantities";
export { readPantryStock } from "./stock-service";

type ItemFilters = {
  search?: string;
  category?: string;
  location?: string;
  status?: string;
};

type ItemPayload = {
  name: string;
  category: string;
  standard_item_id: number | null;
  storage_zone: string;
  quantity: number;
  unit: string;
  minimum_quantity: number;
  best_before: string | null;
  notes: string;
};

type ZonePayload = {
  name: string;
  floor: string;
  room: string;
  details: string;
  acceptance_mode: ZoneAcceptanceMode;
};

type StandardItemPayload = {
  name: string;
  category: string;
  unit: string;
};

const ZONE_ACCEPTANCE_MODES = new Set<ZoneAcceptanceMode>([
  "standardized_only",
  "universal",
  "freeform_only"
]);

function queryDatabase<T extends DatabaseRow = DatabaseRow>(
  context: HouseholdContext, text: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  return queryHouseholdDatabase<T>(context, "pantry", text, params);
}

// Serialize mutations within a household before any catalog, zone or item row
// locks. This also protects new associations during catalog unit propagation.
// The admitted household callback owns the connection and COMMIT/ROLLBACK.
async function withPantryDatabase<T>(
  context: HouseholdContext, callback: (connection: DatabaseExecutor) => Promise<T>
): Promise<T> {
  await queryDatabase(context, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `monura:pantry:mutation:${context.householdId}`
  ]);
  return callback({ query: (text, params) => queryDatabase(context, text, params) });
}

function convertStoredQuantity(quantity: number, from: string, to: string): number {
  try { return convertPantryQuantity(quantity, from, to); }
  catch (error) {
    if (error instanceof QuantityError) throw new ValidationError(error.message);
    throw error;
  }
}

function validateReplacementQuantity(value: unknown, unit: string): void {
  try {
    if (typeof value !== "string" && typeof value !== "number") throw new QuantityError("Enter a numeric target quantity.");
    const amount = parseDecimalQuantity(String(value), { allowZero: true });
    if (normalizeQuantityUnit(unit)) toBaseQuantity(amount, unit);
  } catch (error) {
    if (error instanceof QuantityError) throw new ValidationError(error.message);
    throw error;
  }
}

function hasDifferentUnit(from: string, to: string): boolean {
  return from.trim().toLowerCase() !== to.trim().toLowerCase();
}

function currentTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function parsePositiveNumber(value: unknown, fieldName: string): number {
  if (value === null || value === undefined || value === "") {
    throw new ValidationError(`${fieldName} is required.`);
  }

  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new ValidationError(`${fieldName} must be a number.`);
  }
  if (number < 0) {
    throw new ValidationError(`${fieldName} must be zero or greater.`);
  }
  return roundPantryQuantity(number);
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

function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }

  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function parseBestBefore(value: unknown): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const normalized = String(value);
  if (!parseLocalDate(normalized)) {
    throw new ValidationError("best_before must use YYYY-MM-DD format.");
  }
  return normalized;
}

function normalizeCategory(value: unknown): string {
  const category = cleanText(value || "General", "category", { maxLength: 40 });
  if (!category) {
    return "General";
  }
  return category.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

function normalizePayload(payload: Record<string, unknown>, partial = false): Partial<ItemPayload> {
  const allowedFields = new Set([
    "name",
    "category",
    "standard_item_id",
    "storage_zone",
    "quantity",
    "unit",
    "minimum_quantity",
    "best_before",
    "notes",
    "confirm_unit_change"
  ]);

  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  if ("confirm_unit_change" in payload && (!partial || typeof payload.confirm_unit_change !== "boolean")) {
    throw new ValidationError("confirm_unit_change must be a boolean on an existing item update.");
  }

  const normalized: Partial<ItemPayload> = {};

  if (!partial || "standard_item_id" in payload) {
    const value = payload.standard_item_id;
    if (value === null || value === undefined || value === "") {
      normalized.standard_item_id = null;
    } else {
      const id = Number(value);
      if (!Number.isInteger(id) || id <= 0) {
        throw new ValidationError("standard_item_id must be a positive integer or null.");
      }
      normalized.standard_item_id = id;
    }
  }

  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", {
      required: partial || normalized.standard_item_id === null
    });
  }
  if (!partial || "category" in payload) {
    normalized.category = normalizeCategory(payload.category);
  }
  if (!partial || "storage_zone" in payload) {
    normalized.storage_zone = cleanText(payload.storage_zone, "storage_zone", {
      required: !partial,
      maxLength: MAX_ZONE_NAME_LENGTH
    });
  }
  if (!partial || "quantity" in payload) {
    normalized.quantity = parsePositiveNumber(payload.quantity ?? 1, "quantity");
  }
  if (!partial || "unit" in payload) {
    const unit = cleanText(payload.unit || "pcs", "unit", { maxLength: 20 });
    normalized.unit = normalizePantryUnit(unit || "pcs");
  }
  if (!partial || "minimum_quantity" in payload) {
    normalized.minimum_quantity = parsePositiveNumber(
      payload.minimum_quantity === "" || payload.minimum_quantity === null
        ? 0
        : payload.minimum_quantity ?? 0,
      "minimum_quantity"
    );
  }
  if (!partial || "best_before" in payload) {
    normalized.best_before = parseBestBefore(payload.best_before);
  }
  if (!partial || "notes" in payload) {
    normalized.notes = cleanText(payload.notes || "", "notes", { maxLength: MAX_NOTE_LENGTH });
  }

  return normalized;
}

function normalizeZonePayload(payload: Record<string, unknown>, partial = false): Partial<ZonePayload> {
  const allowedFields = new Set(["name", "floor", "room", "details", "acceptance_mode"]);
  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  const normalized: Partial<ZonePayload> = {};
  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", {
      required: true,
      maxLength: MAX_ZONE_NAME_LENGTH
    });
  }
  if (!partial || "floor" in payload) {
    normalized.floor = cleanText(payload.floor || "", "floor", {
      maxLength: MAX_ZONE_FLOOR_LENGTH
    });
  }
  if (!partial || "room" in payload) {
    normalized.room = cleanText(payload.room || "", "room", {
      maxLength: MAX_ZONE_ROOM_LENGTH
    });
  }
  if (!partial || "details" in payload) {
    normalized.details = cleanText(payload.details || "", "details", {
      maxLength: MAX_ZONE_DETAILS_LENGTH
    });
  }
  if (!partial || "acceptance_mode" in payload) {
    const acceptanceMode = String(payload.acceptance_mode || "universal") as ZoneAcceptanceMode;
    if (!ZONE_ACCEPTANCE_MODES.has(acceptanceMode)) {
      throw new ValidationError(
        "acceptance_mode must be standardized_only, universal, or freeform_only."
      );
    }
    normalized.acceptance_mode = acceptanceMode;
  }
  return normalized;
}

function normalizeStandardItemPayload(
  payload: Record<string, unknown>,
  partial = false
): Partial<StandardItemPayload> {
  const allowedFields = new Set(["name", "category", "unit"]);
  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  const normalized: Partial<StandardItemPayload> = {};
  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", { required: true });
  }
  if (!partial || "category" in payload) {
    normalized.category = normalizeCategory(payload.category);
  }
  if (!partial || "unit" in payload) {
    const unit = cleanText(payload.unit || "pcs", "unit", { maxLength: 20 });
    normalized.unit = normalizePantryUnit(unit || "pcs");
  }
  return normalized;
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function getTodayDate(): Date {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

function rowToZone(row: DatabaseRow): Zone {
  return {
    id: asNumber(row.id),
    name: String(row.name),
    floor: String(row.floor),
    room: String(row.room),
    details: String(row.details),
    acceptanceMode: String(row.acceptance_mode || "universal") as ZoneAcceptanceMode,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function rowToStandardItem(row: DatabaseRow): PantryStandardItem {
  return {
    id: asNumber(row.id),
    referenceId: String(row.reference_id),
    name: String(row.name),
    category: String(row.category),
    unit: String(row.unit),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function rowToItem(row: DatabaseRow): PantryItem {
  const today = getTodayDate();
  const bestBefore = row.best_before ? String(row.best_before) : null;
  let expiryState: PantryItem["expiryState"] = "none";
  let daysUntilExpiry: number | null = null;

  if (bestBefore) {
    const expiryDate = parseLocalDate(bestBefore);
    if (expiryDate) {
      daysUntilExpiry = Math.round((expiryDate.getTime() - today.getTime()) / 86_400_000);
      if (daysUntilExpiry < 0) {
        expiryState = "expired";
      } else if (daysUntilExpiry <= EXPIRY_WARNING_DAYS) {
        expiryState = "expiring";
      } else {
        expiryState = "fresh";
      }
    }
  }

  const minimumQuantity = asNumber(row.minimum_quantity);
  const quantity = asNumber(row.quantity);
  const category = String(row.category);

  return {
    id: asNumber(row.id),
    name: String(row.name),
    category,
    standardItemId: row.standard_item_id === null || row.standard_item_id === undefined
      ? null
      : asNumber(row.standard_item_id),
    storageZone: String(row.storage_zone),
    quantity,
    unit: String(row.unit),
    minimumQuantity,
    bestBefore,
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    expiryState,
    daysUntilExpiry,
    isLowStock: minimumQuantity > 0 ? quantity <= minimumQuantity : false,
    isTrackedCategory: ALLOWED_CATEGORIES.has(category)
  };
}

async function resolveStorageZone(
  connection: DatabaseExecutor,
  zoneName: string
): Promise<{ name: string; acceptanceMode: ZoneAcceptanceMode }> {
  const result = await connection.query<{ name: string; acceptance_mode: string }>(
    "SELECT name, acceptance_mode FROM zones WHERE LOWER(name) = LOWER($1)",
    [zoneName]
  );
  const row = result.rows[0];
  if (!row) {
    throw new ValidationError("storage_zone must match an existing zone.");
  }
  return {
    name: row.name,
    acceptanceMode: String(row.acceptance_mode || "universal") as ZoneAcceptanceMode
  };
}

async function resolveStandardItem(
  connection: DatabaseExecutor,
  standardItemId: number | null
): Promise<PantryStandardItem | null> {
  if (standardItemId === null) {
    return null;
  }
  const result = await connection.query("SELECT * FROM pantry_standard_items WHERE id = $1", [
    standardItemId
  ]);
  if (!result.rows[0]) {
    throw new ValidationError("standard_item_id must match an existing standardized item.");
  }
  return rowToStandardItem(result.rows[0]);
}

function validateZoneItemPolicy(
  acceptanceMode: ZoneAcceptanceMode,
  standardItem: PantryStandardItem | null
): void {
  if (acceptanceMode === "standardized_only" && !standardItem) {
    throw new ValidationError("This zone accepts standardized items only.");
  }
  if (acceptanceMode === "freeform_only" && standardItem) {
    throw new ValidationError("This zone accepts free-form items only.");
  }
}

function matchesStatus(item: PantryItem, status: string): boolean {
  if (status === "all") {
    return true;
  }
  if (status === "low") {
    return item.isLowStock;
  }
  if (status === "expired") {
    return item.expiryState === "expired";
  }
  if (status === "expiring") {
    return item.expiryState === "expiring";
  }
  if (status === "fresh") {
    return item.expiryState === "fresh" && !item.isLowStock;
  }
  return true;
}

function requireObjectPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return payload as Record<string, unknown>;
}

function buildAssignments(columns: string[], startIndex = 1): string {
  return columns.map((column, index) => `${column} = $${startIndex + index}`).join(", ");
}

export async function getZone(context: HouseholdContext, zoneId: number): Promise<Zone | null> {
  const rows = await queryDatabase(context, "SELECT * FROM zones WHERE id = $1", [zoneId]);
  return rows.rows[0] ? rowToZone(rows.rows[0]) : null;
}

export async function fetchZones(context: HouseholdContext): Promise<Zone[]> {
  const rows = await queryDatabase(context, "SELECT * FROM zones ORDER BY LOWER(name) ASC");
  return rows.rows.map(rowToZone);
}

export async function getStandardItem(context: HouseholdContext, standardItemId: number): Promise<PantryStandardItem | null> {
  const rows = await queryDatabase(context, "SELECT * FROM pantry_standard_items WHERE id = $1", [
    standardItemId
  ]);
  return rows.rows[0] ? rowToStandardItem(rows.rows[0]) : null;
}

export async function fetchStandardItems(context: HouseholdContext): Promise<PantryStandardItem[]> {
  const rows = await queryDatabase(context,
    "SELECT * FROM pantry_standard_items ORDER BY LOWER(name) ASC"
  );
  return rows.rows.map(rowToStandardItem);
}

export async function getItem(context: HouseholdContext, itemId: number): Promise<PantryItem | null> {
  const rows = await queryDatabase(context, "SELECT * FROM items WHERE id = $1", [itemId]);
  return rows.rows[0] ? rowToItem(rows.rows[0]) : null;
}

export async function fetchItems(context: HouseholdContext, filters: ItemFilters = {}): Promise<PantryItem[]> {
  const search = (filters.search || "").trim().toLowerCase();
  const category = (filters.category || "all").trim().toLowerCase();
  const location = (filters.location || "all").trim().toLowerCase();
  const status = (filters.status || "all").trim().toLowerCase();

  const clauses: string[] = [];
  const parameters: string[] = [];

  if (search) {
    const searchPattern = `%${search}%`;
    const placeholderBase = parameters.length;
    clauses.push(`
      (
        LOWER(name) LIKE $${placeholderBase + 1}
        OR LOWER(category) LIKE $${placeholderBase + 2}
        OR LOWER(storage_zone) LIKE $${placeholderBase + 3}
        OR LOWER(unit) LIKE $${placeholderBase + 4}
        OR LOWER(notes) LIKE $${placeholderBase + 5}
        OR LOWER(COALESCE(best_before, '')) LIKE $${placeholderBase + 6}
        OR LOWER(CAST(quantity AS TEXT)) LIKE $${placeholderBase + 7}
        OR LOWER(CAST(minimum_quantity AS TEXT)) LIKE $${placeholderBase + 8}
      )
    `);
    parameters.push(
      searchPattern,
      searchPattern,
      searchPattern,
      searchPattern,
      searchPattern,
      searchPattern,
      searchPattern,
      searchPattern
    );
  }

  if (category && category !== "all") {
    clauses.push(`LOWER(category) = $${parameters.length + 1}`);
    parameters.push(category);
  }

  if (location && location !== "all") {
    clauses.push(`LOWER(storage_zone) = $${parameters.length + 1}`);
    parameters.push(location);
  }

  const whereClause = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const rows = await queryDatabase(context,
    `
      SELECT *
      FROM items
      ${whereClause}
      ORDER BY CASE WHEN best_before IS NULL THEN 1 ELSE 0 END, best_before ASC, LOWER(name) ASC
    `,
    parameters
  );

  return rows.rows.map(rowToItem).filter((item) => matchesStatus(item, status));
}

export async function createItem(context: HouseholdContext, payload: unknown): Promise<PantryItem> {
  const input = requireObjectPayload(payload);
  const item = normalizePayload(input) as ItemPayload;
  const now = currentTimestamp();

  return withPantryDatabase(context, async (connection) => {
    const zone = await resolveStorageZone(connection, item.storage_zone);
    const standardItem = await resolveStandardItem(connection, item.standard_item_id);
    validateZoneItemPolicy(zone.acceptanceMode, standardItem);
    item.storage_zone = zone.name;
    if (standardItem) {
      // An omitted unit means the catalog unit; an explicit unit describes the
      // submitted numbers and must never be silently replaced by the catalog.
      if ("unit" in input) {
        item.quantity = convertStoredQuantity(item.quantity, item.unit, standardItem.unit);
        item.minimum_quantity = convertStoredQuantity(item.minimum_quantity, item.unit, standardItem.unit);
      }
      item.name = standardItem.name;
      item.category = standardItem.category;
      item.unit = standardItem.unit;
    }
    const created = await connection.query(
      `
        INSERT INTO items (
          name,
          category,
          standard_item_id,
          storage_zone,
          quantity,
          unit,
          minimum_quantity,
          best_before,
          notes,
          created_at,
          updated_at,
          household_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING *
      `,
      [
        item.name,
        item.category,
        item.standard_item_id,
        item.storage_zone,
        item.quantity,
        item.unit,
        item.minimum_quantity,
        item.best_before,
        item.notes,
        now,
        now,
        context.householdId
      ]
    );

    const row = created.rows[0];
    if (!row) {
      throw new Error("Failed to load the created item.");
    }
    return rowToItem(row);
  });
}

export async function updateItem(context: HouseholdContext, itemId: number, payload: unknown): Promise<PantryItem | null> {
  const input = requireObjectPayload(payload);
  const updates = normalizePayload(input, true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withPantryDatabase(context, async (connection) => {
    const currentResult = await connection.query("SELECT * FROM items WHERE id = $1 FOR UPDATE", [itemId]);
    const current = currentResult.rows[0];
    if (!current) {
      return null;
    }

    const targetZone = await resolveStorageZone(
      connection,
      typeof updates.storage_zone === "string" ? updates.storage_zone : String(current.storage_zone)
    );
    const targetStandardItemId = "standard_item_id" in updates
      ? updates.standard_item_id ?? null
      : current.standard_item_id === null || current.standard_item_id === undefined
        ? null
        : asNumber(current.standard_item_id);
    const standardItem = await resolveStandardItem(connection, targetStandardItemId);
    validateZoneItemPolicy(targetZone.acceptanceMode, standardItem);
    if (typeof updates.storage_zone === "string") {
      updates.storage_zone = targetZone.name;
    }
    const previousUnit = String(current.unit);
    const targetUnit = standardItem?.unit ?? updates.unit ?? previousUnit;
    const inputUnit = updates.unit ?? targetUnit;
    const changedUnit = hasDifferentUnit(previousUnit, targetUnit);
    const confirmedReplacement = input.confirm_unit_change === true;
    if (confirmedReplacement) {
      if (!("quantity" in input) || !("minimum_quantity" in input) || hasDifferentUnit(inputUnit, targetUnit)) {
        throw new ValidationError("Confirm both quantity and minimum_quantity in the target unit.");
      }
      validateReplacementQuantity(input.quantity, targetUnit);
      validateReplacementQuantity(input.minimum_quantity, targetUnit);
    }
    if (changedUnit && !confirmedReplacement) {
      const quantity = convertStoredQuantity(asNumber(current.quantity), previousUnit, targetUnit);
      const minimum = convertStoredQuantity(asNumber(current.minimum_quantity), previousUnit, targetUnit);
      if ((updates.quantity !== undefined && !hasDifferentUnit(inputUnit, targetUnit) && updates.quantity !== quantity) ||
          (updates.minimum_quantity !== undefined && !hasDifferentUnit(inputUnit, targetUnit) && updates.minimum_quantity !== minimum)) {
        throw new ValidationError("Unit change converts stored quantities. To replace them, confirm both target quantities with confirm_unit_change.");
      }
      updates.quantity ??= quantity;
      updates.minimum_quantity ??= minimum;
    }
    // A stale catalog editor may submit kg after the catalog changed to g.
    // Convert only the explicitly submitted amounts; stored amounts already use
    // the current unit. Incompatible hints fail instead of relabelling numbers.
    if (hasDifferentUnit(inputUnit, targetUnit)) {
      if (updates.quantity !== undefined && "quantity" in input) {
        updates.quantity = convertStoredQuantity(updates.quantity, inputUnit, targetUnit);
      }
      if (updates.minimum_quantity !== undefined && "minimum_quantity" in input) {
        updates.minimum_quantity = convertStoredQuantity(updates.minimum_quantity, inputUnit, targetUnit);
      }
    }
    updates.unit = targetUnit;
    if (standardItem) {
      updates.name = standardItem.name;
      updates.category = standardItem.category;
      updates.unit = standardItem.unit;
    }

    const timestamp = currentTimestamp();
    const nextUpdates = { ...updates, updated_at: timestamp };
    const nextColumns = Object.keys(nextUpdates);
    const result = await connection.query(
      `UPDATE items SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), itemId]
    );

    return result.rows[0] ? rowToItem(result.rows[0]) : null;
  });
}

export async function deleteItem(context: HouseholdContext, itemId: number): Promise<boolean> {
  return withPantryDatabase(context, async connection => {
    const result = await connection.query("DELETE FROM items WHERE id = $1", [itemId]);
    return (result.rowCount || 0) > 0;
  });
}

export async function adjustQuantity(context: HouseholdContext, itemId: number, delta: number, expectedUnit?: unknown): Promise<PantryItem | null> {
  if (!Number.isFinite(delta)) throw new ValidationError("delta must be a finite number.");
  if (expectedUnit !== undefined && (typeof expectedUnit !== "string" || !expectedUnit.trim())) {
    throw new ValidationError("expected_unit must be a non-empty unit string.");
  }
  return withPantryDatabase(context, async (connection) => {
    const current = await connection.query<{ quantity: number; unit: string }>(
      "SELECT quantity, unit FROM items WHERE id = $1 FOR UPDATE",
      [itemId]
    );
    if (!current.rows[0]) {
      return null;
    }
    if (typeof expectedUnit === "string" && hasDifferentUnit(expectedUnit, current.rows[0].unit)) {
      throw new ValidationError("Item unit changed. Reload Pantry before adjusting its quantity.");
    }

    const nextQuantity = Math.max(
      0,
      roundPantryQuantity(asNumber(current.rows[0].quantity) + delta)
    );
    const updated = await connection.query(
      "UPDATE items SET quantity = $1, updated_at = $2 WHERE id = $3 RETURNING *",
      [nextQuantity, currentTimestamp(), itemId]
    );
    return updated.rows[0] ? rowToItem(updated.rows[0]) : null;
  });
}

export async function createStandardItem(context: HouseholdContext, payload: unknown): Promise<PantryStandardItem> {
  const item = normalizeStandardItemPayload(
    requireObjectPayload(payload)
  ) as StandardItemPayload;
  const now = currentTimestamp();

  return withPantryDatabase(context, async (connection) => {
    const existing = await connection.query(
      "SELECT id FROM pantry_standard_items WHERE LOWER(name) = LOWER($1)",
      [item.name]
    );
    if (existing.rows[0]) {
      throw new ValidationError("Standardized item name already exists.");
    }
    const created = await connection.query(
      `
        INSERT INTO pantry_standard_items (name, category, unit, created_at, updated_at, household_id)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `,
      [item.name, item.category, item.unit, now, now, context.householdId]
    );
    return rowToStandardItem(created.rows[0]);
  });
}

export async function updateStandardItem(context: HouseholdContext, standardItemId: number,
  payload: unknown
): Promise<PantryStandardItem | null> {
  const updates = normalizeStandardItemPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withPantryDatabase(context, async (connection) => {
    const current = await connection.query(
      "SELECT * FROM pantry_standard_items WHERE id = $1 FOR UPDATE",
      [standardItemId]
    );
    if (!current.rows[0]) {
      return null;
    }
    const nextName = String(updates.name || current.rows[0].name);
    const duplicate = await connection.query(
      "SELECT id FROM pantry_standard_items WHERE id <> $1 AND LOWER(name) = LOWER($2)",
      [standardItemId, nextName]
    );
    if (duplicate.rows[0]) {
      throw new ValidationError("Standardized item name already exists.");
    }

    const targetUnit = updates.unit ?? String(current.rows[0].unit);
    if (hasDifferentUnit(String(current.rows[0].unit), targetUnit)) {
      // Validate the dimensions even for an unused catalog definition.
      convertStoredQuantity(0, String(current.rows[0].unit), targetUnit);
    }
    const linked = await connection.query(
      "SELECT id, quantity, minimum_quantity, unit FROM items WHERE standard_item_id = $1 ORDER BY id FOR UPDATE",
      [standardItemId]
    );
    // Validate every conversion before writing any metadata or quantities.
    const converted = linked.rows.map(row => ({
      id: asNumber(row.id),
      quantity: convertStoredQuantity(asNumber(row.quantity), String(row.unit), targetUnit),
      minimum: convertStoredQuantity(asNumber(row.minimum_quantity), String(row.unit), targetUnit)
    }));

    const updatedAt = currentTimestamp();
    const nextUpdates = { ...updates, updated_at: updatedAt };
    const nextColumns = Object.keys(nextUpdates);
    const updated = await connection.query(
      `UPDATE pantry_standard_items SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), standardItemId]
    );
    const standardItem = rowToStandardItem(updated.rows[0]);
    for (const item of converted) {
      await connection.query(
        `UPDATE items SET name = $1, category = $2, unit = $3, updated_at = $4,
         quantity = $5, minimum_quantity = $6 WHERE id = $7`,
        [standardItem.name, standardItem.category, standardItem.unit, updatedAt, item.quantity, item.minimum, item.id]
      );
    }
    return standardItem;
  });
}

export async function deleteStandardItem(context: HouseholdContext, standardItemId: number): Promise<boolean> {
  return withPantryDatabase(context, async (connection) => {
    const assigned = await connection.query<{ total: number }>(
      "SELECT COUNT(*)::int AS total FROM items WHERE standard_item_id = $1",
      [standardItemId]
    );
    if ((assigned.rows[0]?.total || 0) > 0) {
      throw new ValidationError(
        "Standardized item cannot be deleted while pantry records reference it."
      );
    }
    const deleted = await connection.query("DELETE FROM pantry_standard_items WHERE id = $1", [
      standardItemId
    ]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function createZone(context: HouseholdContext, payload: unknown): Promise<Zone> {
  const zone = normalizeZonePayload(requireObjectPayload(payload)) as ZonePayload;
  const now = currentTimestamp();

  return withPantryDatabase(context, async (connection) => {
    const existing = await connection.query("SELECT id FROM zones WHERE LOWER(name) = LOWER($1)", [
      zone.name
    ]);
    if (existing.rows[0]) {
      throw new ValidationError("Zone name already exists.");
    }

    const created = await connection.query(
      `
        INSERT INTO zones (name, floor, room, details, acceptance_mode, created_at, updated_at, household_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `,
      [zone.name, zone.floor, zone.room, zone.details, zone.acceptance_mode, now, now, context.householdId]
    );

    const row = created.rows[0];
    if (!row) {
      throw new Error("Failed to load the created zone.");
    }
    return rowToZone(row);
  });
}

export async function updateZone(context: HouseholdContext, zoneId: number, payload: unknown): Promise<Zone | null> {
  const updates = normalizeZonePayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withPantryDatabase(context, async (connection) => {
    const currentZoneResult = await connection.query("SELECT * FROM zones WHERE id = $1", [zoneId]);
    const currentZone = currentZoneResult.rows[0];
    if (!currentZone) {
      return null;
    }

    const nextName = String(updates.name || currentZone.name);
    const duplicate = await connection.query(
      "SELECT id FROM zones WHERE id <> $1 AND LOWER(name) = LOWER($2)",
      [zoneId, nextName]
    );
    if (duplicate.rows[0]) {
      throw new ValidationError("Zone name already exists.");
    }

    const nextAcceptanceMode = String(
      updates.acceptance_mode || currentZone.acceptance_mode || "universal"
    ) as ZoneAcceptanceMode;
    if (nextAcceptanceMode !== "universal") {
      const incompatible = await connection.query<{ total: number }>(
        nextAcceptanceMode === "standardized_only"
          ? `SELECT COUNT(*)::int AS total FROM items WHERE LOWER(storage_zone) = LOWER($1) AND standard_item_id IS NULL`
          : `SELECT COUNT(*)::int AS total FROM items WHERE LOWER(storage_zone) = LOWER($1) AND standard_item_id IS NOT NULL`,
        [String(currentZone.name)]
      );
      if ((incompatible.rows[0]?.total || 0) > 0) {
        throw new ValidationError(
          "Move or convert incompatible pantry records before changing this zone policy."
        );
      }
    }

    const previousName = String(currentZone.name);
    const updatedAt = currentTimestamp();
    const nextUpdates = { ...updates, updated_at: updatedAt };
    const nextColumns = Object.keys(nextUpdates);

    const updated = await connection.query(
      `UPDATE zones SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), zoneId]
    );

    if ("name" in updates && nextName.toLowerCase() !== previousName.toLowerCase()) {
      await connection.query(
        `
          UPDATE items
          SET storage_zone = $1, updated_at = $2
          WHERE LOWER(storage_zone) = LOWER($3)
        `,
        [nextName, updatedAt, previousName]
      );
    } else if ("name" in updates && nextName !== previousName) {
      await connection.query(
        `
          UPDATE items
          SET storage_zone = $1, updated_at = $2
          WHERE storage_zone = $3
        `,
        [nextName, updatedAt, previousName]
      );
    }

    return updated.rows[0] ? rowToZone(updated.rows[0]) : null;
  });
}

export async function deleteZone(context: HouseholdContext, zoneId: number): Promise<boolean> {
  return withPantryDatabase(context, async (connection) => {
    const zoneResult = await connection.query<{ name: string }>(
      "SELECT name FROM zones WHERE id = $1",
      [zoneId]
    );
    const zone = zoneResult.rows[0];
    if (!zone) {
      return false;
    }

    const assignedItems = await connection.query<{ total: number }>(
      "SELECT COUNT(*)::int AS total FROM items WHERE LOWER(storage_zone) = LOWER($1)",
      [zone.name]
    );
    if ((assignedItems.rows[0]?.total || 0) > 0) {
      throw new ValidationError("Zone cannot be deleted while pantry items are assigned to it.");
    }

    const deleted = await connection.query("DELETE FROM zones WHERE id = $1", [zoneId]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function computeOverview(context: HouseholdContext, items: PantryItem[]): Promise<OverviewPayload> {
  const expiredItems = items.filter((item) => item.expiryState === "expired");
  const expiringItems = items.filter((item) => item.expiryState === "expiring");
  const lowStockItems = items.filter((item) => item.isLowStock);
  const urgentIds = new Set(
    [...expiredItems, ...expiringItems, ...lowStockItems].map((item) => item.id)
  );
  const storageZones = (await fetchZones(context)).map((zone) => zone.name);
  const categories = [...new Set(items.map((item) => item.category))].sort((left, right) =>
    left.localeCompare(right)
  );

  const alerts: OverviewPayload["alerts"] = [];
  for (const item of expiredItems.slice(0, 2)) {
    alerts.push({
      tone: "danger",
      title: `${item.name} is past its date`,
      detail: `Stored in ${item.storageZone}. Remove it or use it immediately.`
    });
  }
  for (const item of expiringItems.slice(0, 3)) {
    const days = item.daysUntilExpiry ?? 0;
    const dayLabel = days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`;
    alerts.push({
      tone: "warning",
      title: `${item.name} should be used ${dayLabel}`,
      detail: `Best before ${item.bestBefore} in ${item.storageZone}.`
    });
  }
  for (const item of lowStockItems.slice(0, 3)) {
    alerts.push({
      tone: "calm",
      title: `${item.name} is at reserve level`,
      detail: `${item.quantity} ${item.unit} left, target is ${item.minimumQuantity} ${item.unit}.`
    });
  }

  return {
    stats: {
      totalItems: items.length,
      expiredItems: expiredItems.length,
      expiringSoon: expiringItems.length,
      lowStockItems: lowStockItems.length,
      urgentItems: urgentIds.size,
      storageZonesUsed: storageZones.length
    },
    categories,
    storageZones,
    alerts: alerts.slice(0, 6)
  };
}
