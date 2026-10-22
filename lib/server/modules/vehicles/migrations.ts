import { VEHICLES_INCOMPLETE_ENTRIES_MIGRATION } from "@/lib/server/modules/vehicles/incomplete-entries-migration";
import { VEHICLES_HOUSEHOLD_MIGRATION } from "@/lib/server/modules/vehicles/household-migration";
import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import {
  VEHICLES_SCHEMA_V1,
  VEHICLES_SCHEMA_V2,
  VEHICLES_SCHEMA_V3,
  VEHICLES_SCHEMA_V4,
  VEHICLES_SCHEMA_V5,
  VEHICLES_SCHEMA_V6,
  VEHICLES_SCHEMA_V7,
  VEHICLES_SCHEMA_V8,
  VEHICLES_SCHEMA_V9
} from "@/lib/server/modules/vehicles/schema-contracts";

export const VEHICLES_OWNED_TABLES = [
  "vehicle_ocr_draft_items",
  "vehicle_ocr_drafts",
  "vehicle_event_documents",
  "vehicle_service_schedules",
  "vehicle_technical_attributes",
  "vehicle_technical_profiles",
  "vehicle_leases",
  "vehicle_vignettes",
  "vehicle_documents",
  "vehicle_event_items",
  "vehicle_tire_mounts",
  "vehicle_tire_sets",
  "vehicle_events",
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
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 3,
      name: "add-vehicle-events-and-items",
      checksum: "b47ee4cf0418c22ee77e1554c9bad48b4e5581812f126dea09e70536bcf3a7b6",
      statements: [
        `CREATE TABLE IF NOT EXISTS vehicle_events (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL, occurred_on TEXT NOT NULL, odometer_meters INTEGER,
          provider TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
          modification_status TEXT, cleaning_scope TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_events_vehicle_date ON vehicle_events(vehicle_id, occurred_on)`,
        `CREATE TABLE IF NOT EXISTS vehicle_event_items (
          id SERIAL PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES vehicle_events(id) ON DELETE CASCADE,
          description TEXT NOT NULL, cost_rappen INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_event_items_event ON vehicle_event_items(event_id)`
      ]
    }),
    "vehicles@3",
    VEHICLES_SCHEMA_V3
  ),
  withSchemaVerification(
    defineSqlMigration({ version: 4, name: "add-tire-management", checksum: "dde6df640f77f67890e76c8dfb222a30624d46d072b5958a155c4ef42a6d5fcd", statements: [
      `CREATE TABLE IF NOT EXISTS vehicle_tire_sets (
        id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        name TEXT NOT NULL, tire_type TEXT NOT NULL, manufacturer TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
        dimension TEXT NOT NULL DEFAULT '', manufactured_on TEXT, expected_distance_meters INTEGER,
        purchase_cost_rappen INTEGER NOT NULL DEFAULT 0, storage_location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_vehicle_tire_sets_vehicle ON vehicle_tire_sets(vehicle_id)`,
      `CREATE TABLE IF NOT EXISTS vehicle_tire_mounts (
        id SERIAL PRIMARY KEY, tire_set_id INTEGER NOT NULL REFERENCES vehicle_tire_sets(id) ON DELETE CASCADE,
        mounted_on TEXT NOT NULL, mounted_odometer_meters INTEGER NOT NULL,
        removed_on TEXT, removed_odometer_meters INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_vehicle_tire_mounts_set ON vehicle_tire_mounts(tire_set_id)`
    ] }), "vehicles@4", VEHICLES_SCHEMA_V4
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 5,
      name: "add-documents-and-vignettes",
      checksum: "a3e74c8a1cba789cd79f469531660d498bac44e4ac58ef314e84ab66a98f2a77",
      statements: [
        `CREATE TABLE IF NOT EXISTS vehicle_documents (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          document_type TEXT NOT NULL, title TEXT NOT NULL, file_name TEXT NOT NULL,
          storage_name TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_documents_vehicle ON vehicle_documents(vehicle_id)`,
        `CREATE TABLE IF NOT EXISTS vehicle_vignettes (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          country TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', vignette_type TEXT NOT NULL,
          registration_reference TEXT NOT NULL DEFAULT '', valid_from TEXT NOT NULL, valid_until TEXT,
          cost_rappen INTEGER NOT NULL DEFAULT 0, remind_on TEXT,
          document_id INTEGER REFERENCES vehicle_documents(id) ON DELETE SET NULL,
          notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_vignettes_vehicle_validity ON vehicle_vignettes(vehicle_id, valid_until)`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_vignettes_document ON vehicle_vignettes(document_id)`
      ]
    }),
    "vehicles@5",
    VEHICLES_SCHEMA_V5
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 6,
      name: "add-leasing",
      checksum: "1d36ac56139a7272fb63c6189102f788726b6983f40906fa4337ef0c118daeed",
      statements: [
        `CREATE TABLE IF NOT EXISTS vehicle_leases (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL UNIQUE REFERENCES vehicles(id) ON DELETE CASCADE,
          contract_start TEXT NOT NULL, contract_end TEXT NOT NULL,
          rate_rappen INTEGER NOT NULL, payment_interval TEXT NOT NULL,
          distance_limit_type TEXT NOT NULL, distance_limit_meters INTEGER NOT NULL,
          start_odometer_meters INTEGER NOT NULL,
          document_id INTEGER REFERENCES vehicle_documents(id) ON DELETE SET NULL,
          notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_leases_document ON vehicle_leases(document_id)`
      ]
    }),
    "vehicles@6",
    VEHICLES_SCHEMA_V6
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 7,
      name: "add-technical-data-and-service-planning",
      checksum: "23e733ec3e08a6a09284e53fb18e9504905b32d99d355e39578a17866633907d",
      statements: [
        `CREATE TABLE IF NOT EXISTS vehicle_technical_profiles (
          vehicle_id INTEGER PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
          type_approval_number TEXT NOT NULL DEFAULT '', power_watts INTEGER, displacement_cc INTEGER,
          curb_weight_grams INTEGER, gross_weight_grams INTEGER, payload_grams INTEGER,
          towing_capacity_grams INTEGER, seats INTEGER, notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS vehicle_technical_attributes (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          name TEXT NOT NULL, value TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_technical_attributes_vehicle ON vehicle_technical_attributes(vehicle_id)`,
        `CREATE TABLE IF NOT EXISTS vehicle_service_schedules (
          event_id INTEGER PRIMARY KEY REFERENCES vehicle_events(id) ON DELETE CASCADE,
          due_on TEXT, due_odometer_meters INTEGER
        )`,
        `CREATE TABLE IF NOT EXISTS vehicle_event_documents (
          event_id INTEGER PRIMARY KEY REFERENCES vehicle_events(id) ON DELETE CASCADE,
          document_id INTEGER NOT NULL REFERENCES vehicle_documents(id) ON DELETE CASCADE
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_event_documents_document ON vehicle_event_documents(document_id)`
      ]
    }),
    "vehicles@7",
    VEHICLES_SCHEMA_V7
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 8,
      name: "add-ocr-drafts",
      checksum: "fb2376475bbf84d5c4e66ce9ecf6ea682c14595cefb1d32afdbe3cae45cdf0b3",
      statements: [
        `CREATE TABLE IF NOT EXISTS vehicle_ocr_drafts (
          id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
          document_id INTEGER NOT NULL REFERENCES vehicle_documents(id) ON DELETE CASCADE,
          target_event_type TEXT NOT NULL, raw_text TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '',
          occurred_on TEXT, odometer_meters INTEGER, description TEXT NOT NULL DEFAULT '', confidence_milli INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'draft', confirmed_event_id INTEGER REFERENCES vehicle_events(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_ocr_drafts_vehicle_status ON vehicle_ocr_drafts(vehicle_id,status)`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_ocr_drafts_document ON vehicle_ocr_drafts(document_id)`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_ocr_drafts_confirmed_event ON vehicle_ocr_drafts(confirmed_event_id)`,
        `CREATE TABLE IF NOT EXISTS vehicle_ocr_draft_items (
          id SERIAL PRIMARY KEY, draft_id INTEGER NOT NULL REFERENCES vehicle_ocr_drafts(id) ON DELETE CASCADE,
          raw_text TEXT NOT NULL DEFAULT '', description TEXT NOT NULL,
          cost_rappen INTEGER NOT NULL DEFAULT 0, confidence_milli INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE INDEX IF NOT EXISTS idx_vehicle_ocr_draft_items_draft ON vehicle_ocr_draft_items(draft_id)`
      ]
    }),
    "vehicles@8",
    VEHICLES_SCHEMA_V8
  ),
  withSchemaVerification(
    defineSqlMigration({
      version: 9,
      name: "add-periodic-electricity",
      checksum: "cdae1778aa1168c5471278bf9d588152d044ac206a534b51b2a42131fb0935a3",
      statements: [
        `ALTER TABLE vehicle_energy_entries ADD COLUMN IF NOT EXISTS period_start TEXT`,
        `ALTER TABLE vehicle_energy_entries ADD COLUMN IF NOT EXISTS period_end TEXT`,
        `ALTER TABLE vehicle_energy_entries ADD CONSTRAINT vehicle_energy_period_valid CHECK (
          (period_start IS NULL AND period_end IS NULL) OR
          (period_start IS NOT NULL AND period_end IS NOT NULL AND period_start <= period_end
           AND occurred_on = period_end AND energy_type = 'electric' AND unit = 'kwh'
           AND odometer_meters IS NULL AND is_full = FALSE)
        )`
      ]
    }),
    "vehicles@9",
    VEHICLES_SCHEMA_V9
  ),
  VEHICLES_HOUSEHOLD_MIGRATION,
  VEHICLES_INCOMPLETE_ENTRIES_MIGRATION
] as const;
