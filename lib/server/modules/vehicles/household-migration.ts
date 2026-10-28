import type { DatabaseExecutor } from "@/lib/server/db";
import type { MigrationSchemaContract } from "@/lib/server/migration-schema";
import { defineHouseholdMigrationV1, verifyHouseholdTables } from "@/lib/server/households/migration-v1";
import { VEHICLES_SCHEMA_V9 } from "@/lib/server/modules/vehicles/schema-contracts";

// Append-only v10. Existing flat attachments stay in place; metadata explicitly
// binds legacy storage to the confirmed household. New uploads use its directory.
const schema = VEHICLES_SCHEMA_V9;
const tables = schema.tables.map(table => table.name);
const references = (schema.foreignKeys ?? []).map(key => ({
  table: key.table, columns: ["household_id", key.column], parent: key.referencedTable,
  parentColumns: ["household_id", key.referencedColumn],
  deleteRule: { CASCADE: "c", RESTRICT: "r", "SET NULL": "n", "NO ACTION": "a" }[key.deleteRule]
}));
export const VEHICLES_HOUSEHOLD_SCHEMA: MigrationSchemaContract = {
  tables: schema.tables.map(table => ({ ...table,
    columns: [...table.columns, ["household_id", "uuid", false] as const,
      ...(table.name === "vehicle_documents" ? [["storage_layout", "text", false] as const] : [])],
    primaryKey: table.primaryKey.includes("id") ? table.primaryKey : ["household_id", ...table.primaryKey],
    ...(table.name === "vehicle_documents" ? { defaults: { ...table.defaults, storage_layout: "'legacy'::text" } } : {})
  })),
  indexes: [...(schema.indexes ?? []).map(index => index.name === "vehicle_leases_vehicle_id_key"
    ? { ...index, definitionIncludes: ["household_id", ...index.definitionIncludes] } : index),
    ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] }))]
};

export async function verifyVehiclesHouseholdBoundary(database: DatabaseExecutor): Promise<void> {
  await verifyHouseholdTables(database, "vehicles", tables, references);
}

export const VEHICLES_HOUSEHOLD_MIGRATION = defineHouseholdMigrationV1({
  moduleId: "vehicles", version: 10, name: "isolate-vehicles-and-document-storage-by-household", checksum: "519c61a443cdcd27893500c124bb0914a36957c1cd9f42b69dcf5619d615c6fe",
  tables, references,
  statements: [
    ...schema.tables.flatMap(table => [
      `ALTER TABLE ${table.name} ADD COLUMN household_id UUID`,
      `UPDATE ${table.name} SET household_id = $1 WHERE household_id IS NULL`,
      `ALTER TABLE ${table.name} ALTER COLUMN household_id SET NOT NULL`,
      `ALTER TABLE ${table.name} ADD CONSTRAINT ${table.name}_household_fkey FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT`,
      `CREATE INDEX idx_${table.name}_household ON ${table.name}(household_id)`,
      ...(table.primaryKey.includes("id")
        ? [`ALTER TABLE ${table.name} ADD CONSTRAINT ${table.name}_household_id_unique UNIQUE (household_id, id)`]
        : [`ALTER TABLE ${table.name} DROP CONSTRAINT ${table.name}_pkey`,
          `ALTER TABLE ${table.name} ADD CONSTRAINT ${table.name}_pkey PRIMARY KEY (household_id, ${table.primaryKey.join(", ")})`])
    ]),
    "ALTER TABLE vehicle_documents ADD COLUMN storage_layout TEXT NOT NULL DEFAULT 'legacy'",
    "ALTER TABLE vehicle_documents ADD CONSTRAINT vehicle_documents_storage_layout_valid CHECK (storage_layout IN ('legacy', 'household'))",
    "ALTER TABLE vehicle_leases DROP CONSTRAINT vehicle_leases_vehicle_id_key",
    "CREATE UNIQUE INDEX vehicle_leases_vehicle_id_key ON vehicle_leases(household_id, vehicle_id)",
    ...(schema.foreignKeys ?? []).flatMap(key => [
      `ALTER TABLE ${key.table} DROP CONSTRAINT ${key.table}_${key.column}_fkey`,
      `ALTER TABLE ${key.table} ADD CONSTRAINT ${key.table}_${key.column}_household_fkey FOREIGN KEY (household_id, ${key.column}) REFERENCES ${key.referencedTable}(household_id, ${key.referencedColumn}) ON DELETE ${key.deleteRule}${key.deleteRule === "SET NULL" ? ` (${key.column})` : ""}`
    ])
  ],
  contract: VEHICLES_HOUSEHOLD_SCHEMA
});
