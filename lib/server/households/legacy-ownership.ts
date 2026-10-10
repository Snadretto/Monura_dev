// Startup/operator preflight; inventories disabled legacy data without initializing it.
import { MODULE_IDS } from "@/lib/modules";
import { withCoreAdministrationTransaction } from "@/lib/server/db";
import { getModuleOwnedTables } from "@/lib/server/module-data";
import { inspectModuleFiles } from "@/lib/server/module-files";
import { quoteDatabaseIdentifier as quote } from "./rls";

export async function assertLegacyOwnershipConfirmed(): Promise<void> {
  await withCoreAdministrationTransaction(async database => {
    if ((await database.query("SELECT household_id FROM monura_legacy_household WHERE singleton_id=1")).rows.length) return;
    for (const moduleId of MODULE_IDS) {
      const tables = (await database.query<{ name: string; converted: boolean }>(
        `SELECT c.relname AS name, EXISTS (SELECT 1 FROM pg_attribute a
           WHERE a.attrelid=c.oid AND a.attname='household_id' AND a.atttypid='uuid'::regtype
             AND a.attnotnull AND NOT a.attisdropped) AS converted
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname=current_schema() AND c.relkind='r' AND c.relname=ANY($1::text[])`,
        [getModuleOwnedTables(moduleId)]
      )).rows;
      for (const table of tables.filter(t => !t.converted)) {
        if ((await database.query(`SELECT 1 FROM ${quote(table.name)} LIMIT 1`)).rows.length) {
          throw new Error(`Confirm the original household with upgrade-households.sh before starting: ${moduleId} has legacy data (including disabled modules).`);
        }
      }
      if ((!tables.length || tables.some(t => !t.converted)) && (await inspectModuleFiles(moduleId)).fileCount) {
        throw new Error(`Confirm the original household with upgrade-households.sh before starting: ${moduleId} has legacy files.`);
      }
    }
  });
}
