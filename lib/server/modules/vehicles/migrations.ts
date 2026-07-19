import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import { VEHICLES_SCHEMA_V1 } from "@/lib/server/modules/vehicles/schema-contracts";

export const VEHICLES_OWNED_TABLES = ["vehicles"] as const;

export const VEHICLES_MIGRATIONS = [
  withSchemaVerification(
    defineSqlMigration({
      version: 1,
      name: "create-vehicles-foundation",
      checksum: "8b14269f09024c86ff5b51772d86d00eccf3310d46a619afa7499a4dfd346415",
      statements: [
        `
        CREATE TABLE IF NOT EXISTS vehicles (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          vehicle_type TEXT NOT NULL,
          manufacturer TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          variant TEXT NOT NULL DEFAULT '',
          model_year INTEGER,
          vin TEXT NOT NULL DEFAULT '',
          registration_number TEXT NOT NULL DEFAULT '',
          ownership_type TEXT NOT NULL DEFAULT 'owned',
          acquisition_date TEXT,
          acquisition_odometer_km INTEGER,
          acquisition_cost_rappen INTEGER NOT NULL DEFAULT 0,
          energy_type TEXT NOT NULL DEFAULT 'none',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        `
      ]
    }),
    "vehicles@1",
    VEHICLES_SCHEMA_V1
  )
] as const;
