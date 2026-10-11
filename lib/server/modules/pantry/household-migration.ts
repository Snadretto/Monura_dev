import { defineHouseholdMigrationV1 } from "@/lib/server/households/migration-v1";
import { PANTRY_SCHEMA_V2 } from "@/lib/server/modules/pantry/schema-contracts";

const tables = ["items", "zones", "pantry_standard_items"] as const;
export const PANTRY_HOUSEHOLD_MIGRATION = defineHouseholdMigrationV1({
  moduleId: "pantry", version: 3, name: "isolate-pantry-by-household", checksum: "a24409ae6d7f6cbdd799b1a7229f5520bd4bc51bc4be32b203bcbda305d4fb71",
  tables,
  statements: [
    ...tables.flatMap(table => [
      `ALTER TABLE ${table} ADD COLUMN household_id UUID`,
      `UPDATE ${table} SET household_id = $1 WHERE household_id IS NULL`,
      `ALTER TABLE ${table} ALTER COLUMN household_id SET NOT NULL`,
      `ALTER TABLE ${table} ADD CONSTRAINT ${table}_household_fkey FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT`,
      `CREATE INDEX idx_${table}_household ON ${table}(household_id)`
    ]),
    "DROP INDEX idx_zones_name_lower_unique",
    "DROP INDEX idx_pantry_standard_items_name_lower_unique",
    "CREATE UNIQUE INDEX idx_zones_name_lower_unique ON zones(household_id, LOWER(name))",
    "CREATE UNIQUE INDEX idx_pantry_standard_items_name_lower_unique ON pantry_standard_items(household_id, LOWER(name))",
    "ALTER TABLE pantry_standard_items ADD CONSTRAINT pantry_standard_items_household_id_unique UNIQUE (household_id, id)",
    "ALTER TABLE items DROP CONSTRAINT items_standard_item_id_fkey",
    "ALTER TABLE items ADD CONSTRAINT items_household_standard_item_fkey FOREIGN KEY (household_id, standard_item_id) REFERENCES pantry_standard_items(household_id, id) ON DELETE RESTRICT"
  ],
  references: [{ table: "items", columns: ["household_id", "standard_item_id"], parent: "pantry_standard_items", parentColumns: ["household_id", "id"], deleteRule: "r" }],
  contract: {
    tables: PANTRY_SCHEMA_V2.tables.map(table => ({ ...table, columns: [...table.columns, ["household_id", "uuid", false] as const] })),
    indexes: [...PANTRY_SCHEMA_V2.indexes!.map(index => index.unique ? { ...index, definitionIncludes: ["household_id", ...index.definitionIncludes] } : index),
      ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] }))]
  }
});
