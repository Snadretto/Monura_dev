import {
  defineSchemaTable,
  type MigrationSchemaContract
} from "@/lib/server/migration-schema";

const zones = defineSchemaTable(
  "zones",
  {
    id: "integer",
    name: "text",
    floor: "text",
    room: "text",
    details: "text",
    acceptance_mode: "text",
    created_at: "text",
    updated_at: "text"
  },
  {
    defaults: {
      id: "@sequence",
      floor: "''::text",
      room: "''::text",
      details: "''::text",
      acceptance_mode: "'universal'::text"
    },
    primaryKey: ["id"]
  }
);

const standardItems = defineSchemaTable(
  "pantry_standard_items",
  {
    id: "integer",
    name: "text",
    category: "text",
    unit: "text",
    created_at: "text",
    updated_at: "text"
  },
  { defaults: { id: "@sequence" }, primaryKey: ["id"] }
);

const itemColumnTypes = {
  id: "integer",
  name: "text",
  category: "text",
  storage_zone: "text",
  quantity: "double precision",
  unit: "text",
  minimum_quantity: "double precision",
  best_before: "text",
  notes: "text",
  created_at: "text",
  updated_at: "text"
} as const;

const itemsV1 = defineSchemaTable("items", itemColumnTypes, {
  defaults: {
    id: "@sequence",
    minimum_quantity: "0",
    notes: "''::text"
  },
  nullable: ["best_before"],
  optionalColumns: [["standard_item_id", "integer", true]],
  primaryKey: ["id"]
});

const itemsV2 = defineSchemaTable(
  "items",
  { ...itemColumnTypes, standard_item_id: "integer" },
  {
    defaults: {
      id: "@sequence",
      minimum_quantity: "0",
      notes: "''::text"
    },
    nullable: ["best_before", "standard_item_id"],
    primaryKey: ["id"]
  }
);

export const PANTRY_SCHEMA_V1: MigrationSchemaContract = {
  tables: [zones, standardItems, itemsV1]
};

export const PANTRY_SCHEMA_V2: MigrationSchemaContract = {
  tables: [zones, standardItems, itemsV2],
  foreignKeys: [
    {
      table: "items",
      column: "standard_item_id",
      referencedTable: "pantry_standard_items",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    }
  ],
  indexes: [
    {
      name: "idx_zones_name_lower_unique",
      table: "zones",
      unique: true,
      definitionIncludes: ["lower(name)"]
    },
    {
      name: "idx_pantry_standard_items_name_lower_unique",
      table: "pantry_standard_items",
      unique: true,
      definitionIncludes: ["lower(name)"]
    },
    {
      name: "idx_items_standard_item_id",
      table: "items",
      unique: false,
      definitionIncludes: ["standard_item_id"]
    }
  ]
};
