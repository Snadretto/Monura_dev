import { withSchemaVerification } from "@/lib/server/migration-schema";
import { defineSqlMigration } from "@/lib/server/module-migration";
import { CORE_HOUSEHOLD_SCHEMA_V1 } from "@/lib/server/core/schema-contracts";
import { CORE_RECIPES_REGISTRATION_MIGRATION } from "./recipes-registration-migration";

// Core is never a selectable module or a module-purge target.
export const CORE_OWNED_TABLES = [
  "monura_core_migrations",
  "monura_household_audit",
  "monura_household_memberships",
  "monura_household_modules",
  "monura_households",
  "monura_identities",
  "monura_legacy_household",
  "monura_module_migrations"
] as const;

export const CORE_MIGRATIONS = [
  withSchemaVerification(defineSqlMigration({
    version: 1,
    name: "create-household-foundation",
    checksum: "ff55d6634d21afe2fcc599023aefa49af8a34a34c34630efc00067a7af23c363",
    statements: [
      `CREATE TABLE IF NOT EXISTS monura_identities (
        id UUID PRIMARY KEY,
        issuer TEXT NOT NULL CHECK (issuer <> ''),
        subject TEXT NOT NULL CHECK (subject <> ''),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        is_instance_admin BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_monura_identities_issuer_subject
       ON monura_identities (issuer, subject)`,
      `CREATE TABLE IF NOT EXISTS monura_households (
        id UUID PRIMARY KEY,
        name TEXT NOT NULL CHECK (name <> ''),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS monura_household_memberships (
        household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
        identity_id UUID NOT NULL REFERENCES monura_identities(id) ON DELETE RESTRICT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (household_id, identity_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_monura_memberships_identity
       ON monura_household_memberships (identity_id, household_id)`,
      `CREATE TABLE IF NOT EXISTS monura_household_modules (
        household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
        module_id TEXT NOT NULL CHECK (module_id IN ('pantry', 'planning', 'budget', 'vehicles')),
        is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (household_id, module_id)
      )`,
      `CREATE TABLE IF NOT EXISTS monura_household_audit (
        id UUID PRIMARY KEY,
        household_id UUID REFERENCES monura_households(id) ON DELETE RESTRICT,
        actor_identity_id UUID REFERENCES monura_identities(id) ON DELETE RESTRICT,
        action TEXT NOT NULL CHECK (action <> ''),
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_monura_audit_household_created
       ON monura_household_audit (household_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS monura_legacy_household (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
        confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    ]
  }), "core@1", CORE_HOUSEHOLD_SCHEMA_V1),
  CORE_RECIPES_REGISTRATION_MIGRATION
] as const;
