import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { attestPantryStock, type RawStockPosition } from "@/lib/server/integrations/pantry-stock-proof";
import type { PantryStandardItem } from "@/lib/types";

export async function readPantryStock(context: HouseholdContext) {
  // One MVCC statement includes catalog identities, all linked zones and free rows.
  // DOUBLE PRECISION is read as text so NaN/legacy precision can be reviewed safely.
  const rows = (await queryHouseholdDatabase(context, "pantry", `SELECT s.id AS catalog_id,s.reference_id,s.name AS catalog_name,s.category,s.unit AS catalog_unit,s.created_at,s.updated_at,
    i.id AS item_id,i.standard_item_id,i.name AS item_name,i.storage_zone,i.quantity::text AS quantity,i.unit AS item_unit,i.best_before
    FROM pantry_standard_items s FULL JOIN items i ON i.household_id=s.household_id AND i.standard_item_id=s.id
    ORDER BY s.id NULLS LAST,i.id`)).rows;
  const catalog = new Map<number, PantryStandardItem>(), positions: RawStockPosition[] = [];
  for (const row of rows) {
    if (row.catalog_id != null) catalog.set(Number(row.catalog_id), { id: Number(row.catalog_id), referenceId: String(row.reference_id), name: String(row.catalog_name), category: String(row.category), unit: String(row.catalog_unit), createdAt: String(row.created_at), updatedAt: String(row.updated_at) });
    if (row.item_id != null) positions.push({ id: Number(row.item_id), standardItemId: row.standard_item_id == null ? null : Number(row.standard_item_id), name: String(row.item_name), storageZone: String(row.storage_zone), quantity: String(row.quantity), unit: String(row.item_unit), bestBefore: row.best_before == null ? null : String(row.best_before) });
  }
  return attestPantryStock(context, { readAt: new Date().toISOString(), catalog: [...catalog.values()], positions });
}
