import type { ModuleMigration } from "@/lib/server/db";
import { PANTRY_HOUSEHOLD_MIGRATION } from "@/lib/server/modules/pantry/household-migration";
import { PANTRY_REFERENCE_MIGRATION } from "./reference-migration";
import { PANTRY_BOOKING_MIGRATION, PANTRY_BOOKING_TABLES } from "./booking-migration";
import {
  canonicalMigrationPayload,
  defineSqlMigration
} from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import {
  PANTRY_SCHEMA_V1,
  PANTRY_SCHEMA_V2
} from "@/lib/server/modules/pantry/schema-contracts";

export const PANTRY_OWNED_TABLES = [
  ...PANTRY_BOOKING_TABLES,
  "items",
  "zones",
  "pantry_standard_items"
] as const;

const PANTRY_POLICY_MIGRATION_PROGRAM = {
  format: "monura/pantry-programmed-migration/v1",
  statements: [
    `
        ALTER TABLE zones
        ADD COLUMN IF NOT EXISTS acceptance_mode TEXT NOT NULL DEFAULT 'universal'
      `,
    `
        ALTER TABLE items
        ADD COLUMN IF NOT EXISTS standard_item_id INTEGER
          REFERENCES pantry_standard_items(id) ON DELETE RESTRICT
      `,
    `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_zones_name_lower_unique ON zones (LOWER(name))
      `,
    `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pantry_standard_items_name_lower_unique
        ON pantry_standard_items (LOWER(name))
      `,
    `
        CREATE INDEX IF NOT EXISTS idx_items_standard_item_id ON items(standard_item_id)
      `
  ],
  zoneBackfill: {
    select: `
        SELECT DISTINCT storage_zone
        FROM items
        WHERE storage_zone <> ''
      `,
    insert: `
            INSERT INTO zones (name, floor, room, details, created_at, updated_at)
            VALUES ($1, '', '', '', $2, $3)
            ON CONFLICT DO NOTHING
          `,
    nameNormalization: "trim-and-skip-empty",
    timestamp: "utc-iso-8601-seconds"
  }
} as const;

const pantryPolicyMigration: ModuleMigration = withSchemaVerification({
  version: 2,
  name: "add-pantry-policies-and-indexes",
  checksum: "35ca41e71c06948b713d6c2a2e3e261f55e93c1ae5cec58033710d81fb73bf44",
  payload: canonicalMigrationPayload(PANTRY_POLICY_MIGRATION_PROGRAM),
  async up(database) {
    for (const statement of PANTRY_POLICY_MIGRATION_PROGRAM.statements) {
      await database.query(statement);
    }

    const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const zoneBackfillRows = await database.query<{ storage_zone: string }>(
      PANTRY_POLICY_MIGRATION_PROGRAM.zoneBackfill.select
    );

    for (const row of zoneBackfillRows.rows) {
      const zoneName = String(row.storage_zone || "").trim();
      if (!zoneName) continue;

      await database.query(PANTRY_POLICY_MIGRATION_PROGRAM.zoneBackfill.insert, [
        zoneName,
        now,
        now
      ]);
    }
  }
}, "pantry@2", PANTRY_SCHEMA_V2);

export const PANTRY_MIGRATIONS = [
  withSchemaVerification(
    defineSqlMigration({
      version: 1,
      name: "create-pantry-schema",
      checksum: "18a53716d8b6ca0fe63921068117c850821f87b8470ac24fd185d8667dc8261b",
      statements: [
        `
        CREATE TABLE IF NOT EXISTS zones (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          floor TEXT NOT NULL DEFAULT '',
          room TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          acceptance_mode TEXT NOT NULL DEFAULT 'universal',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
        `
        CREATE TABLE IF NOT EXISTS pantry_standard_items (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          unit TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS items (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          storage_zone TEXT NOT NULL,
          quantity DOUBLE PRECISION NOT NULL,
          unit TEXT NOT NULL,
          minimum_quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
          best_before TEXT,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        `
      ]
    }),
    "pantry@1",
    PANTRY_SCHEMA_V1
  ),
  pantryPolicyMigration,
  PANTRY_HOUSEHOLD_MIGRATION,
  PANTRY_REFERENCE_MIGRATION,
  PANTRY_BOOKING_MIGRATION
] as const;
