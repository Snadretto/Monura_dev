import {
  MAX_NOTE_LENGTH,
  MAX_SHOPPING_ENTRY_AMOUNT_LENGTH,
  MAX_SHOPPING_ENTRY_DETAILS_LENGTH,
  MAX_SHOPPING_ENTRY_UNIT_LENGTH,
  MAX_SHOPPING_LIST_NAME_LENGTH,
  MAX_SHOPPING_LIST_NOTE_LENGTH
} from "@/lib/server/config";
import {
  type DatabaseExecutor,
  type DatabaseQueryResult,
  type DatabaseRow,
} from "@/lib/server/db";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { PlanningConflictError, ValidationError } from "@/lib/server/errors";
import { lockPlanningMutation } from "./mutation-lock";
import { lockShoppingItem, guardShoppingOrigin } from "./shopping-origin";
import { parseDecimalQuantity, quantityDecimal } from "@/lib/quantities";
import type { ShoppingList, ShoppingListItem } from "@/lib/types";
import { purchaseBookingSource, attestStockBookingSource } from "@/lib/server/integrations/stock-booking-proofs";

export async function fetchPurchaseBookingSources(context: HouseholdContext) {
  const items=(await fetchShoppingLists(context)).flatMap(list=>list.items).filter(item=>item.isChecked);
  if (items.length>500) throw new ValidationError("At most 500 picked shopping items can be reviewed at once.");
  return items.map(purchaseBookingSource);
}
export async function readPurchaseBookingSource(context: HouseholdContext,id:string) {
  if (!/^[1-9]\d{0,9}$/.test(id) || Number(id)>2147483647) throw new ValidationError("Choose a shopping item.");
  const item=await getShoppingListItem(context,Number(id));
  if (!item || !item.isChecked) throw new PlanningConflictError("Pick the shopping item first, then explicitly confirm put-away.");
  return attestStockBookingSource(context,purchaseBookingSource(item));
}

export {
  createPlanningIngredient, deletePlanningIngredient, fetchPlanningIngredients, getPlanningIngredient,
  updatePlanningIngredient, createRecipe, fetchRecipes, getRecipe, getRecipeSnapshot, updateRecipe
} from "./recipe-service";
export {
  fetchPlannedMeals, getPlannedMeal, createPlannedMeal, updatePlannedMeal, refreshPlannedMeal, deletePlannedMeal,
  fetchProcurementRuns, createProcurementRun, updateProcurementRun, finishProcurementRun
} from "./meal-service";
export { setPlanningPantryLink, validatePantryLink } from "./pantry-link-service";
export { fetchStarterCatalog, importStarterRecipes } from "./starter-service";
export { previewRecipeUrlImport, saveImportedRecipe } from "./recipe-import-service";
export { prepareProcurementPreview, saveProcurementPreview, prepareProcurementConfirmation, confirmProcurementPreview } from "./procurement-service";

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

function parseBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && (value === 0 || value === 1)) return Boolean(value);

  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  throw new ValidationError(`${fieldName} must be a boolean.`);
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
    updatedAt: String(row.updated_at),
    source: row.source === "recipe_run" ? "recipe_run" : "manual",
    runId: row.run_id == null ? null : String(row.run_id),
    ingredientId: row.ingredient_id == null ? null : String(row.ingredient_id),
    structuredQuantity: row.structured_quantity == null ? null : quantityDecimal(parseDecimalQuantity(String(row.structured_quantity))),
    provenance: (row.provenance ?? []) as ShoppingListItem["provenance"],
    purchaseGenerationId: row.purchase_generation == null ? null : String(row.purchase_generation),
    runStatus: (row.run_status ?? null) as ShoppingListItem["runStatus"]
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

async function queryPlanningDatabase<T extends DatabaseRow = DatabaseRow>(
  context: HouseholdContext, text: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  return queryHouseholdDatabase<T>(context, "planning", text, params);
}

// Reuse the admitted connection; the household callback owns COMMIT/ROLLBACK.
async function withPlanningDatabase<T>(
  context: HouseholdContext, callback: (connection: DatabaseExecutor) => Promise<T>
): Promise<T> {
  return callback({ query: (text, params) => queryPlanningDatabase(context, text, params) });
}

async function fetchShoppingListItemsMap(
  connection: DatabaseExecutor,
  shoppingListIds: number[]
): Promise<Map<number, ShoppingListItem[]>> {
  if (!shoppingListIds.length) return new Map();

  const placeholders = shoppingListIds.map((_, index) => `$${index + 1}`).join(", ");
  const rows = await connection.query(
    `SELECT i.*,r.status AS run_status
     FROM shopping_list_items i LEFT JOIN planning_procurement_runs r ON r.id=i.run_id AND r.household_id=i.household_id
     WHERE i.shopping_list_id IN (${placeholders})
     ORDER BY i.is_checked ASC, i.updated_at DESC, LOWER(i.name) ASC`,
    shoppingListIds
  );

  const grouped = new Map<number, ShoppingListItem[]>();
  for (const shoppingListId of shoppingListIds) grouped.set(shoppingListId, []);
  for (const row of rows.rows) {
    const item = rowToShoppingListItem(row);
    grouped.get(item.shoppingListId)?.push(item);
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

function requireObjectPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return payload as Record<string, unknown>;
}

function buildAssignments(columns: string[], startIndex = 1): string {
  return columns.map((column, index) => `${column} = $${startIndex + index}`).join(", ");
}

export async function fetchShoppingLists(context: HouseholdContext): Promise<ShoppingList[]> {
  const rows = await queryPlanningDatabase(context,
    `SELECT *
     FROM shopping_lists
     ORDER BY updated_at DESC, created_at DESC, LOWER(name) ASC`
  );
  const shoppingListIds = rows.rows.map((row) => asNumber(row.id));
  const itemsByList = await fetchShoppingListItemsMap(
    { query: (text, params) => queryPlanningDatabase(context, text, params) },
    shoppingListIds
  );
  return rows.rows.map((row) =>
    buildShoppingListPayload(row, itemsByList.get(asNumber(row.id)) || [])
  );
}

export async function getShoppingList(context: HouseholdContext, shoppingListId: number): Promise<ShoppingList | null> {
  const rows = await queryPlanningDatabase(context, "SELECT * FROM shopping_lists WHERE id = $1", [
    shoppingListId
  ]);
  const row = rows.rows[0];
  if (!row) return null;

  const itemsByList = await fetchShoppingListItemsMap(
    { query: (text, params) => queryPlanningDatabase(context, text, params) },
    [shoppingListId]
  );
  return buildShoppingListPayload(row, itemsByList.get(shoppingListId) || []);
}

export async function getShoppingListItem(context: HouseholdContext, shoppingItemId: number
): Promise<ShoppingListItem | null> {
  const rows = await queryPlanningDatabase(context,
    "SELECT i.*,r.status AS run_status FROM shopping_list_items i LEFT JOIN planning_procurement_runs r ON r.id=i.run_id AND r.household_id=i.household_id WHERE i.id = $1",
    [shoppingItemId]
  );
  return rows.rows[0] ? rowToShoppingListItem(rows.rows[0]) : null;
}

export async function createShoppingList(context: HouseholdContext, payload: unknown): Promise<ShoppingList> {
  const shoppingList = normalizeShoppingListPayload(
    requireObjectPayload(payload)
  ) as ShoppingListPayload;
  const now = currentTimestamp();

  return withPlanningDatabase(context, async (connection) => {
    const created = await connection.query(
      `INSERT INTO shopping_lists (name, notes, created_at, updated_at, household_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [shoppingList.name, shoppingList.notes, now, now, context.householdId]
    );
    const row = created.rows[0];
    if (!row) throw new Error("Failed to load the created shopping list.");
    return buildShoppingListPayload(row, []);
  });
}

export async function updateShoppingList(context: HouseholdContext, shoppingListId: number,
  payload: unknown
): Promise<ShoppingList | null> {
  await lockPlanningMutation(context);
  const updates = normalizeShoppingListPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) throw new ValidationError("Provide at least one field to update.");

  await withPlanningDatabase(context, async (connection) => {
    const nextUpdates = { ...updates, updated_at: currentTimestamp() };
    const nextColumns = Object.keys(nextUpdates);
    await connection.query(
      `UPDATE shopping_lists SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1}`,
      [
        ...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]),
        shoppingListId
      ]
    );
  });
  return getShoppingList(context, shoppingListId);
}

export async function deleteShoppingList(context: HouseholdContext, shoppingListId: number): Promise<boolean> {
  await lockPlanningMutation(context);
  const runs = await queryPlanningDatabase(context, "SELECT id,status FROM planning_procurement_runs WHERE shopping_list_id=$1 FOR UPDATE", [shoppingListId]);
  if (runs.rows.some(run => run.status === "active")) throw new PlanningConflictError("Close or cancel the active procurement run before deleting its shopping list.");
  await queryPlanningDatabase(context, "UPDATE planning_procurement_runs SET shopping_list_id=NULL WHERE shopping_list_id=$1", [shoppingListId]);
  return withPlanningDatabase(context, async (connection) => {
    await connection.query("DELETE FROM shopping_list_items WHERE shopping_list_id = $1", [
      shoppingListId
    ]);
    const deleted = await connection.query("DELETE FROM shopping_lists WHERE id = $1", [
      shoppingListId
    ]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function createShoppingListItem(context: HouseholdContext, shoppingListId: number,
  payload: unknown
): Promise<ShoppingListItem | null> {
  const shoppingItem = normalizeShoppingListEntryPayload(
    requireObjectPayload(payload)
  ) as ShoppingListEntryPayload;
  const now = currentTimestamp();
  await lockPlanningMutation(context);

  return withPlanningDatabase(context, async (connection) => {
    const shoppingList = await connection.query("SELECT id FROM shopping_lists WHERE id = $1", [
      shoppingListId
    ]);
    if (!shoppingList.rows[0]) return null;

    const created = await connection.query(
      `INSERT INTO shopping_list_items
         (shopping_list_id, name, amount, unit, details, notes, is_checked, created_at, updated_at, household_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        shoppingListId,
        shoppingItem.name,
        shoppingItem.amount,
        shoppingItem.unit,
        shoppingItem.details,
        shoppingItem.notes,
        shoppingItem.is_checked,
        now,
        now,
        context.householdId
      ]
    );
    await touchShoppingList(connection, shoppingListId, now);
    return created.rows[0] ? rowToShoppingListItem(created.rows[0]) : null;
  });
}

export async function updateShoppingListItem(context: HouseholdContext, shoppingItemId: number,
  payload: unknown
): Promise<ShoppingListItem | null> {
  const updates = normalizeShoppingListEntryPayload(requireObjectPayload(payload), true);
  const columns = Object.keys(updates);
  if (!columns.length) throw new ValidationError("Provide at least one field to update.");

  return withPlanningDatabase(context, async (connection) => {
    const currentItem = await lockShoppingItem(context, shoppingItemId);
    if (!currentItem) return null;

    const generation = await guardShoppingOrigin(context, currentItem, updates);

    const updatedAt = currentTimestamp();
    const nextUpdates = { ...updates, ...generation, updated_at: updatedAt };
    const nextColumns = Object.keys(nextUpdates);
    const updated = await connection.query(
      `UPDATE shopping_list_items SET ${buildAssignments(nextColumns)} WHERE id = $${nextColumns.length + 1} RETURNING *`,
      [
        ...nextColumns.map((column) => nextUpdates[column as keyof typeof nextUpdates]),
        shoppingItemId
      ]
    );
    await touchShoppingList(connection, asNumber(currentItem.shopping_list_id), updatedAt);
    return updated.rows[0] ? rowToShoppingListItem({ ...updated.rows[0], run_status: currentItem.run_status }) : null;
  });
}

export async function deleteShoppingListItem(context: HouseholdContext, shoppingItemId: number): Promise<boolean> {
  return withPlanningDatabase(context, async (connection) => {
    const currentItem = await lockShoppingItem(context, shoppingItemId);
    if (!currentItem) return false;
    await guardShoppingOrigin(context, currentItem, null);

    const updatedAt = currentTimestamp();
    const deleted = await connection.query("DELETE FROM shopping_list_items WHERE id = $1", [
      shoppingItemId
    ]);
    await touchShoppingList(connection, asNumber(currentItem.shopping_list_id), updatedAt);
    return (deleted.rowCount || 0) > 0;
  });
}

export { attestActiveProcurementRun, prepareProcurementRunChange, saveProcurementRunChange } from "./run-integration-service";
export { readCoordinatedProcurementInput, saveCoordinatedProcurementPreview, prepareCoordinatedProcurementConfirmation, confirmCoordinatedProcurementPreview } from "./procurement-integration-service";
