import {
  ALLOWED_CATEGORIES,
  EXPIRY_WARNING_DAYS,
  KEYCLOAK_CLIENT_ID,
  KEYCLOAK_REALM,
  KEYCLOAK_REDIRECT_URI,
  KEYCLOAK_URL,
  MAX_NOTE_LENGTH,
  MAX_SHOPPING_ENTRY_AMOUNT_LENGTH,
  MAX_SHOPPING_ENTRY_DETAILS_LENGTH,
  MAX_SHOPPING_ENTRY_UNIT_LENGTH,
  MAX_SHOPPING_LIST_NAME_LENGTH,
  MAX_SHOPPING_LIST_NOTE_LENGTH,
  MAX_ZONE_DETAILS_LENGTH,
  MAX_ZONE_FLOOR_LENGTH,
  MAX_ZONE_NAME_LENGTH,
  MAX_ZONE_ROOM_LENGTH
} from "@/lib/server/config";
import { buildRealmUrl } from "@/lib/server/auth";
import {
  type DatabaseConnection,
  type DatabaseExecutor,
  type DatabaseRow,
  queryDatabase,
  withTransaction
} from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import type {
  AuthConfigPayload,
  OverviewPayload,
  PantryItem,
  PantryStandardItem,
  ShoppingList,
  ShoppingListItem,
  Zone,
  ZoneAcceptanceMode
} from "@/lib/types";
import { roundPantryQuantity } from "@/lib/pantry-units";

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

type ShoppingListPayload = {
  name: string;
  notes: string;
};

type ShoppingListEntryPayload = {
  name: string;
  amount: string;
  unit: string;
  details: string;
  notes: string;
  is_checked: boolean;
};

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

function parseBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number" && (value === 0 || value === 1)) {
    return Boolean(value);
  }

  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "off"].includes(normalized)) {
    return false;
  }

  throw new ValidationError(`${fieldName} must be a boolean.`);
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
    "notes"
  ]);

  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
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
    normalized.unit = unit || "pcs";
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
    normalized.unit = unit || "pcs";
  }
  return normalized;
}

function normalizeShoppingListPayload(
  payload: Record<string, unknown>,
  partial = false
): Partial<ShoppingListPayload> {
  const allowedFields = new Set(["name", "notes"]);
  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  const normalized: Partial<ShoppingListPayload> = {};
  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", {
      required: true,
      maxLength: MAX_SHOPPING_LIST_NAME_LENGTH
    });
  }
  if (!partial || "notes" in payload) {
    normalized.notes = cleanText(payload.notes || "", "notes", {
      maxLength: MAX_SHOPPING_LIST_NOTE_LENGTH
    });
  }
  return normalized;
}

function normalizeShoppingListEntryPayload(
  payload: Record<string, unknown>,
  partial = false
): Partial<ShoppingListEntryPayload> {
  const allowedFields = new Set(["name", "amount", "unit", "details", "notes", "is_checked"]);
  const unexpected = Object.keys(payload).filter((key) => !allowedFields.has(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }

  const normalized: Partial<ShoppingListEntryPayload> = {};
  if (!partial || "name" in payload) {
    normalized.name = cleanText(payload.name, "name", { required: true });
  }
  if (!partial || "amount" in payload) {
    normalized.amount = cleanText(payload.amount || "", "amount", {
      maxLength: MAX_SHOPPING_ENTRY_AMOUNT_LENGTH
    });
  }
  if (!partial || "unit" in payload) {
    normalized.unit = cleanText(payload.unit || "", "unit", {
      maxLength: MAX_SHOPPING_ENTRY_UNIT_LENGTH
    });
  }
  if (!partial || "details" in payload) {
    normalized.details = cleanText(payload.details || "", "details", {
      maxLength: MAX_SHOPPING_ENTRY_DETAILS_LENGTH
    });
  }
  if (!partial || "notes" in payload) {
    normalized.notes = cleanText(payload.notes || "", "notes", {
      maxLength: MAX_NOTE_LENGTH
    });
  }
  if (!partial || "is_checked" in payload) {
    normalized.is_checked = parseBoolean(payload.is_checked ?? false, "is_checked");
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

function rowToShoppingListItem(row: DatabaseRow): ShoppingListItem {
  return {
    id: asNumber(row.id),
    shoppingListId: asNumber(row.shopping_list_id),
    name: String(row.name),
    amount: String(row.amount),
    unit: String(row.unit),
    details: String(row.details),
    notes: String(row.notes),
    isChecked: Boolean(row.is_checked),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function buildShoppingListPayload(row: DatabaseRow, items: ShoppingListItem[]): ShoppingList {
  const checkedItems = items.filter((item) => item.isChecked).length;
  return {
    id: asNumber(row.id),
    name: String(row.name),
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    totalItems: items.length,
    checkedItems,
    pendingItems: items.length - checkedItems,
    items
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

async function fetchShoppingListItemsMap(
  connection: DatabaseExecutor,
  shoppingListIds: number[]
): Promise<Map<number, ShoppingListItem[]>> {
  if (!shoppingListIds.length) {
    return new Map();
  }

  const placeholders = shoppingListIds.map((_, index) => `$${index + 1}`).join(", ");
  const rows = await connection.query(
    `
      SELECT *
      FROM shopping_list_items
      WHERE shopping_list_id IN (${placeholders})
      ORDER BY is_checked ASC, updated_at DESC, LOWER(name) ASC
    `,
    shoppingListIds
  );

  const grouped = new Map<number, ShoppingListItem[]>();
  for (const shoppingListId of shoppingListIds) {
    grouped.set(shoppingListId, []);
  }

  for (const row of rows.rows) {
    const item = rowToShoppingListItem(row);
    const entries = grouped.get(item.shoppingListId) || [];
    entries.push(item);
    grouped.set(item.shoppingListId, entries);
  }

  return grouped;
}

async function touchShoppingList(
  connection: DatabaseExecutor,
  shoppingListId: number,
  timestamp: string
): Promise<void> {
  await connection.query("UPDATE shopping_lists SET updated_at = $1 WHERE id = $2", [
    timestamp,
    shoppingListId
  ]);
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

export async function getZone(zoneId: number): Promise<Zone | null> {
  const rows = await queryDatabase("SELECT * FROM zones WHERE id = $1", [zoneId]);
  return rows.rows[0] ? rowToZone(rows.rows[0]) : null;
}

export async function fetchZones(): Promise<Zone[]> {
  const rows = await queryDatabase("SELECT * FROM zones ORDER BY LOWER(name) ASC");
  return rows.rows.map(rowToZone);
}

export async function getStandardItem(standardItemId: number): Promise<PantryStandardItem | null> {
  const rows = await queryDatabase("SELECT * FROM pantry_standard_items WHERE id = $1", [
    standardItemId
  ]);
  return rows.rows[0] ? rowToStandardItem(rows.rows[0]) : null;
}

export async function fetchStandardItems(): Promise<PantryStandardItem[]> {
  const rows = await queryDatabase(
    "SELECT * FROM pantry_standard_items ORDER BY LOWER(name) ASC"
  );
  return rows.rows.map(rowToStandardItem);
}

export async function getItem(itemId: number): Promise<PantryItem | null> {
  const rows = await queryDatabase("SELECT * FROM items WHERE id = $1", [itemId]);
  return rows.rows[0] ? rowToItem(rows.rows[0]) : null;
}

export async function fetchShoppingLists(): Promise<ShoppingList[]> {
  const rows = await queryDatabase(
    `
      SELECT *
      FROM shopping_lists
      ORDER BY updated_at DESC, created_at DESC, LOWER(name) ASC
    `
  );

  const shoppingListIds = rows.rows.map((row) => asNumber(row.id));
  const itemsByList = await fetchShoppingListItemsMap(
    {
      query: queryDatabase
    },
    shoppingListIds
  );

  return rows.rows.map((row) => buildShoppingListPayload(row, itemsByList.get(asNumber(row.id)) || []));
}

export async function getShoppingList(shoppingListId: number): Promise<ShoppingList | null> {
  const rows = await queryDatabase("SELECT * FROM shopping_lists WHERE id = $1", [shoppingListId]);
  const row = rows.rows[0];
  if (!row) {
    return null;
  }

  const itemsByList = await fetchShoppingListItemsMap(
    {
      query: queryDatabase
    },
    [shoppingListId]
  );
  return buildShoppingListPayload(row, itemsByList.get(shoppingListId) || []);
}

export async function getShoppingListItem(shoppingItemId: number): Promise<ShoppingListItem | null> {
  const rows = await queryDatabase("SELECT * FROM shopping_list_items WHERE id = $1", [shoppingItemId]);
  return rows.rows[0] ? rowToShoppingListItem(rows.rows[0]) : null;
}

export async function fetchItems(filters: ItemFilters = {}): Promise<PantryItem[]> {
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
  const rows = await queryDatabase(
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

export async function createItem(payload: unknown): Promise<PantryItem> {
  const item = normalizePayload(requireObjectPayload(payload)) as ItemPayload;
  const now = currentTimestamp();

  return withTransaction(async (connection) => {
    const zone = await resolveStorageZone(connection, item.storage_zone);
    const standardItem = await resolveStandardItem(connection, item.standard_item_id);
    validateZoneItemPolicy(zone.acceptanceMode, standardItem);
    item.storage_zone = zone.name;
    if (standardItem) {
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
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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
        now
      ]
    );

    const row = created.rows[0];
    if (!row) {
      throw new Error("Failed to load the created item.");
    }
    return rowToItem(row);
  });
}

export async function updateItem(itemId: number, payload: unknown): Promise<PantryItem | null> {
  const updates = normalizePayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withTransaction(async (connection) => {
    const currentResult = await connection.query("SELECT * FROM items WHERE id = $1", [itemId]);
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

export async function deleteItem(itemId: number): Promise<boolean> {
  const result = await queryDatabase("DELETE FROM items WHERE id = $1", [itemId]);
  return (result.rowCount || 0) > 0;
}

export async function adjustQuantity(itemId: number, delta: number): Promise<PantryItem | null> {
  return withTransaction(async (connection) => {
    const current = await connection.query<{ quantity: number }>(
      "SELECT quantity FROM items WHERE id = $1",
      [itemId]
    );
    if (!current.rows[0]) {
      return null;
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

export async function createStandardItem(payload: unknown): Promise<PantryStandardItem> {
  const item = normalizeStandardItemPayload(
    requireObjectPayload(payload)
  ) as StandardItemPayload;
  const now = currentTimestamp();

  return withTransaction(async (connection) => {
    const existing = await connection.query(
      "SELECT id FROM pantry_standard_items WHERE LOWER(name) = LOWER($1)",
      [item.name]
    );
    if (existing.rows[0]) {
      throw new ValidationError("Standardized item name already exists.");
    }
    const created = await connection.query(
      `
        INSERT INTO pantry_standard_items (name, category, unit, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING *
      `,
      [item.name, item.category, item.unit, now, now]
    );
    return rowToStandardItem(created.rows[0]);
  });
}

export async function updateStandardItem(
  standardItemId: number,
  payload: unknown
): Promise<PantryStandardItem | null> {
  const updates = normalizeStandardItemPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withTransaction(async (connection) => {
    const current = await connection.query(
      "SELECT * FROM pantry_standard_items WHERE id = $1",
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

    const updatedAt = currentTimestamp();
    const nextUpdates = { ...updates, updated_at: updatedAt };
    const nextColumns = Object.keys(nextUpdates);
    const updated = await connection.query(
      `UPDATE pantry_standard_items SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), standardItemId]
    );
    const standardItem = rowToStandardItem(updated.rows[0]);
    await connection.query(
      `
        UPDATE items
        SET name = $1, category = $2, unit = $3, updated_at = $4
        WHERE standard_item_id = $5
      `,
      [standardItem.name, standardItem.category, standardItem.unit, updatedAt, standardItemId]
    );
    return standardItem;
  });
}

export async function deleteStandardItem(standardItemId: number): Promise<boolean> {
  return withTransaction(async (connection) => {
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

export async function createZone(payload: unknown): Promise<Zone> {
  const zone = normalizeZonePayload(requireObjectPayload(payload)) as ZonePayload;
  const now = currentTimestamp();

  return withTransaction(async (connection) => {
    const existing = await connection.query("SELECT id FROM zones WHERE LOWER(name) = LOWER($1)", [
      zone.name
    ]);
    if (existing.rows[0]) {
      throw new ValidationError("Zone name already exists.");
    }

    const created = await connection.query(
      `
        INSERT INTO zones (name, floor, room, details, acceptance_mode, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *
      `,
      [zone.name, zone.floor, zone.room, zone.details, zone.acceptance_mode, now, now]
    );

    const row = created.rows[0];
    if (!row) {
      throw new Error("Failed to load the created zone.");
    }
    return rowToZone(row);
  });
}

export async function updateZone(zoneId: number, payload: unknown): Promise<Zone | null> {
  const updates = normalizeZonePayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withTransaction(async (connection) => {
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

export async function deleteZone(zoneId: number): Promise<boolean> {
  return withTransaction(async (connection) => {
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

export async function createShoppingList(payload: unknown): Promise<ShoppingList> {
  const shoppingList = normalizeShoppingListPayload(
    requireObjectPayload(payload)
  ) as ShoppingListPayload;
  const now = currentTimestamp();

  return withTransaction(async (connection) => {
    const created = await connection.query(
      `
        INSERT INTO shopping_lists (name, notes, created_at, updated_at)
        VALUES ($1, $2, $3, $4)
        RETURNING *
      `,
      [shoppingList.name, shoppingList.notes, now, now]
    );

    const row = created.rows[0];
    if (!row) {
      throw new Error("Failed to load the created shopping list.");
    }
    return buildShoppingListPayload(row, []);
  });
}

export async function updateShoppingList(
  shoppingListId: number,
  payload: unknown
): Promise<ShoppingList | null> {
  const updates = normalizeShoppingListPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  await withTransaction(async (connection) => {
    const nextUpdates = { ...updates, updated_at: currentTimestamp() };
    const nextColumns = Object.keys(nextUpdates);
    await connection.query(
      `UPDATE shopping_lists SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1}`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), shoppingListId]
    );
  });

  return getShoppingList(shoppingListId);
}

export async function deleteShoppingList(shoppingListId: number): Promise<boolean> {
  return withTransaction(async (connection) => {
    await connection.query("DELETE FROM shopping_list_items WHERE shopping_list_id = $1", [shoppingListId]);
    const deleted = await connection.query("DELETE FROM shopping_lists WHERE id = $1", [shoppingListId]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function createShoppingListItem(
  shoppingListId: number,
  payload: unknown
): Promise<ShoppingListItem | null> {
  const shoppingItem = normalizeShoppingListEntryPayload(
    requireObjectPayload(payload)
  ) as ShoppingListEntryPayload;
  const now = currentTimestamp();

  return withTransaction(async (connection) => {
    const shoppingList = await connection.query("SELECT id FROM shopping_lists WHERE id = $1", [
      shoppingListId
    ]);
    if (!shoppingList.rows[0]) {
      return null;
    }

    const created = await connection.query(
      `
        INSERT INTO shopping_list_items (
          shopping_list_id,
          name,
          amount,
          unit,
          details,
          notes,
          is_checked,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `,
      [
        shoppingListId,
        shoppingItem.name,
        shoppingItem.amount,
        shoppingItem.unit,
        shoppingItem.details,
        shoppingItem.notes,
        shoppingItem.is_checked,
        now,
        now
      ]
    );
    await touchShoppingList(connection, shoppingListId, now);

    return created.rows[0] ? rowToShoppingListItem(created.rows[0]) : null;
  });
}

export async function updateShoppingListItem(
  shoppingItemId: number,
  payload: unknown
): Promise<ShoppingListItem | null> {
  const updates = normalizeShoppingListEntryPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) {
    throw new ValidationError("Provide at least one field to update.");
  }

  return withTransaction(async (connection) => {
    const currentItemResult = await connection.query<{ shopping_list_id: number }>(
      "SELECT shopping_list_id FROM shopping_list_items WHERE id = $1",
      [shoppingItemId]
    );
    const currentItem = currentItemResult.rows[0];
    if (!currentItem) {
      return null;
    }

    const updatedAt = currentTimestamp();
    const nextUpdates = { ...updates, updated_at: updatedAt };
    const nextColumns = Object.keys(nextUpdates);
    const updated = await connection.query(
      `UPDATE shopping_list_items SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]), shoppingItemId]
    );
    await touchShoppingList(connection, asNumber(currentItem.shopping_list_id), updatedAt);

    return updated.rows[0] ? rowToShoppingListItem(updated.rows[0]) : null;
  });
}

export async function deleteShoppingListItem(shoppingItemId: number): Promise<boolean> {
  return withTransaction(async (connection) => {
    const currentItemResult = await connection.query<{ shopping_list_id: number }>(
      "SELECT shopping_list_id FROM shopping_list_items WHERE id = $1",
      [shoppingItemId]
    );
    const currentItem = currentItemResult.rows[0];
    if (!currentItem) {
      return false;
    }

    const updatedAt = currentTimestamp();
    const deleted = await connection.query("DELETE FROM shopping_list_items WHERE id = $1", [
      shoppingItemId
    ]);
    await touchShoppingList(connection, asNumber(currentItem.shopping_list_id), updatedAt);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function computeOverview(items: PantryItem[]): Promise<OverviewPayload> {
  const expiredItems = items.filter((item) => item.expiryState === "expired");
  const expiringItems = items.filter((item) => item.expiryState === "expiring");
  const lowStockItems = items.filter((item) => item.isLowStock);
  const urgentIds = new Set(
    [...expiredItems, ...expiringItems, ...lowStockItems].map((item) => item.id)
  );
  const storageZones = (await fetchZones()).map((zone) => zone.name);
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

export function buildLegacyAuthConfig(user: AuthConfigPayload["user"] = null): AuthConfigPayload {
  return {
    enabled: Boolean(KEYCLOAK_URL && KEYCLOAK_REALM && KEYCLOAK_CLIENT_ID && KEYCLOAK_REDIRECT_URI),
    authenticated: Boolean(user),
    keycloakUrl: KEYCLOAK_URL,
    realm: KEYCLOAK_REALM,
    clientId: KEYCLOAK_CLIENT_ID,
    redirectUri: KEYCLOAK_REDIRECT_URI,
    realmUrl: buildRealmUrl(),
    loginUrl: "/auth/login",
    logoutUrl: "/auth/logout",
    appUrl: "/",
    user
  };
}
