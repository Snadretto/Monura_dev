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
