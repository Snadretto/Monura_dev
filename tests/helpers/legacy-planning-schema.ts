import type { DatabaseExecutor } from "@/lib/server/db";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";

// Explicitly reconstruct a historical installation. New runtime installations
// own Planning v7; retained v6 migration/service tests must name their old input.
export async function seedLegacyPlanningSchema(database: DatabaseExecutor) {
  const migration = PLANNING_MIGRATIONS[0];
  await database.query("BEGIN");
  try {
    await migration.up(database);
    await database.query("INSERT INTO monura_module_migrations (module_id,version,name,checksum,app_revision) VALUES ('planning',$1,$2,$3,'synthetic-historical-fixture')", [migration.version,migration.name,migration.checksum]);
    await database.query("COMMIT");
  } catch (error) { await database.query("ROLLBACK"); throw error; }
}
