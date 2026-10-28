import { defineHouseholdMigrationV1 } from "@/lib/server/households/migration-v1";
import { PLANNING_SCHEMA_V1 } from "@/lib/server/modules/planning/schema-contracts";

const tables = ["shopping_lists", "shopping_list_items"] as const;
export const PLANNING_HOUSEHOLD_MIGRATION = defineHouseholdMigrationV1({
  moduleId: "planning", version: 2, name: "isolate-planning-by-household", checksum: "135b9de2be319e81745b06627585706155aedcb4a2da137f09b66257872079c5",
  tables,
  statements: [
    ...tables.flatMap(table => [
      `ALTER TABLE ${table} ADD COLUMN household_id UUID`,
      `UPDATE ${table} SET household_id = $1 WHERE household_id IS NULL`,
      `ALTER TABLE ${table} ALTER COLUMN household_id SET NOT NULL`,
      `ALTER TABLE ${table} ADD CONSTRAINT ${table}_household_fkey FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT`,
      `CREATE INDEX idx_${table}_household ON ${table}(household_id)`
    ]),
    "ALTER TABLE shopping_lists ADD CONSTRAINT shopping_lists_household_id_unique UNIQUE (household_id, id)",
    "ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_list_items_shopping_list_id_fkey",
    "ALTER TABLE shopping_list_items ADD CONSTRAINT shopping_list_items_household_list_fkey FOREIGN KEY (household_id, shopping_list_id) REFERENCES shopping_lists(household_id, id) ON DELETE CASCADE"
  ],
  references: [{ table: "shopping_list_items", columns: ["household_id", "shopping_list_id"], parent: "shopping_lists", parentColumns: ["household_id", "id"], deleteRule: "c" }],
  optionalReferences: [
    { table: "shopping_list_items", columns: ["household_id", "run_id"], parent: "planning_procurement_runs", parentColumns: ["household_id", "id"], deleteRule: "r" },
    { table: "shopping_list_items", columns: ["household_id", "ingredient_id"], parent: "planning_ingredients", parentColumns: ["household_id", "id"], deleteRule: "r" }
  ],
  contract: {
    tables: PLANNING_SCHEMA_V1.tables.map(table => ({ ...table, columns: [...table.columns, ["household_id", "uuid", false] as const] })),
    indexes: [...PLANNING_SCHEMA_V1.indexes!, ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] }))]
  }
});
