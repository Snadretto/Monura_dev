import {
  defineSchemaTable,
  type MigrationSchemaContract
} from "@/lib/server/migration-schema";

export const VEHICLES_SCHEMA_V1: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "vehicles",
      {
        id: "integer",
        name: "text",
        vehicle_type: "text",
        manufacturer: "text",
        model: "text",
        variant: "text",
        model_year: "integer",
        vin: "text",
        registration_number: "text",
        ownership_type: "text",
        acquisition_date: "text",
        acquisition_odometer_km: "integer",
        acquisition_cost_rappen: "integer",
        energy_type: "text",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          manufacturer: "''::text",
          model: "''::text",
          variant: "''::text",
          vin: "''::text",
          registration_number: "''::text",
          ownership_type: "'owned'::text",
          acquisition_cost_rappen: "0",
          energy_type: "'none'::text",
          notes: "''::text"
        },
        nullable: ["model_year", "acquisition_date", "acquisition_odometer_km"],
        primaryKey: ["id"]
      }
    )
  ]
};

export const VEHICLES_SCHEMA_V2: MigrationSchemaContract = {
  tables: [
    ...VEHICLES_SCHEMA_V1.tables,
    defineSchemaTable(
      "vehicle_mileage_entries",
      {
        id: "integer",
        vehicle_id: "integer",
        occurred_on: "text",
        entry_type: "text",
        odometer_meters: "integer",
        distance_meters: "integer",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: { id: "@sequence", notes: "''::text" },
        nullable: ["odometer_meters", "distance_meters"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "vehicle_energy_entries",
      {
        id: "integer",
        vehicle_id: "integer",
        occurred_on: "text",
        odometer_meters: "integer",
        energy_type: "text",
        quantity_milliunits: "integer",
        unit: "text",
        total_cost_rappen: "integer",
        is_full: "boolean",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          total_cost_rappen: "0",
          is_full: "false",
          notes: "''::text"
        },
        nullable: ["odometer_meters"],
        primaryKey: ["id"]
      }
    )
  ],
  foreignKeys: [
    {
      table: "vehicle_mileage_entries",
      column: "vehicle_id",
      referencedTable: "vehicles",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    },
    {
      table: "vehicle_energy_entries",
      column: "vehicle_id",
      referencedTable: "vehicles",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    }
  ],
  indexes: [
    {
      name: "idx_vehicle_mileage_entries_vehicle_date",
      table: "vehicle_mileage_entries",
      unique: false,
      definitionIncludes: ["vehicle_id", "occurred_on"]
    },
    {
      name: "idx_vehicle_energy_entries_vehicle_date",
      table: "vehicle_energy_entries",
      unique: false,
      definitionIncludes: ["vehicle_id", "occurred_on"]
    }
  ]
};
