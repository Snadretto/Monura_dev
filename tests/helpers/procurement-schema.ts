import type { DatabaseExecutor } from "@/lib/server/db";

// Reconstruct a pre-v5 fixture before exercising historical upgrades. Only used
// with the synthetic, disposable schemas created by PostgreSQL test fixtures.
export async function dropProcurementSchema(database: DatabaseExecutor) {
  await database.query("DROP TABLE planning_starter_recipe_imports, planning_starter_ingredient_links");
  await database.query("DROP TABLE planning_procurement_previews");
  await database.query("ALTER TABLE shopping_list_items DROP COLUMN source, DROP COLUMN run_id, DROP COLUMN ingredient_id, DROP COLUMN structured_quantity, DROP COLUMN provenance, DROP COLUMN purchase_generation");
  await database.query("DELETE FROM monura_module_migrations WHERE module_id='planning' AND version>=5");
}
