import {
  defineSchemaTable,
  type MigrationSchemaContract
} from "@/lib/server/migration-schema";

export const PLANNING_SCHEMA_V1: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "shopping_lists",
      {
        id: "integer",
        name: "text",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: { id: "@sequence", notes: "''::text" },
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "shopping_list_items",
      {
        id: "integer",
        shopping_list_id: "integer",
        name: "text",
        amount: "text",
        unit: "text",
        details: "text",
        notes: "text",
        is_checked: "boolean",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          amount: "''::text",
          unit: "''::text",
          details: "''::text",
          notes: "''::text",
          is_checked: "false"
        },
        optionalColumns: [["source", "text", false], ["run_id", "uuid", true], ["ingredient_id", "uuid", true],
          ["structured_quantity", "numeric", true], ["provenance", "jsonb", false], ["purchase_generation", "uuid", true]],
        primaryKey: ["id"]
      }
    )
  ],
  foreignKeys: [
    {
      table: "shopping_list_items",
      column: "shopping_list_id",
      referencedTable: "shopping_lists",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    }
  ],
  indexes: [
    {
      name: "idx_shopping_list_items_list_id",
      table: "shopping_list_items",
      unique: false,
      definitionIncludes: ["shopping_list_id"]
    }
  ]
};
