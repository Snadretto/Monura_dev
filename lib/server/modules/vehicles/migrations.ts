import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import {
  VEHICLES_SCHEMA_V1,
  VEHICLES_SCHEMA_V2
} from "@/lib/server/modules/vehicles/schema-contracts";

export const VEHICLES_OWNED_TABLES = [
  "vehicle_energy_entries",
  "vehicle_mileage_entries",
  "vehicles"
] as const;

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
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 2,
      name: "add-mileage-and-energy-history",
      checksum: "956341a2c7a65e973dfd6d60ca9eb08055aac9836f462b95f6ecfee70b29b50b",
      statements: [
        `
        CREATE TABLE IF NOT EXISTS vehicle_mileage_entries (
          id SERIAL PRIMARY KEY,
          vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          occurred_on TEXT NOT NULL,
          entry_type TEXT NOT NULL,
          odometer_meters INTEGER,
          distance_meters INTEGER,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        `,
        `
        CREATE INDEX IF NOT EXISTS idx_vehicle_mileage_entries_vehicle_date
        ON vehicle_mileage_entries(vehicle_id, occurred_on)
        `,
        `
        CREATE TABLE IF NOT EXISTS vehicle_energy_entries (
          id SERIAL PRIMARY KEY,
          vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          occurred_on TEXT NOT NULL,
          odometer_meters INTEGER,
          energy_type TEXT NOT NULL,
          quantity_milliunits INTEGER NOT NULL,
          unit TEXT NOT NULL,
          total_cost_rappen INTEGER NOT NULL DEFAULT 0,
          is_full BOOLEAN NOT NULL DEFAULT FALSE,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        `,
        `
        CREATE INDEX IF NOT EXISTS idx_vehicle_energy_entries_vehicle_date
        ON vehicle_energy_entries(vehicle_id, occurred_on)
        `
      ]
    }),
    "vehicles@2",
    VEHICLES_SCHEMA_V2
  )
] as const;
