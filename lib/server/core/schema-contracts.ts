import { defineSchemaTable, type MigrationSchemaContract } from "@/lib/server/migration-schema";

const timestamp = "timestamp with time zone";

export const CORE_LEDGER_SCHEMA: MigrationSchemaContract = {
  tables: [defineSchemaTable("monura_core_migrations", {
    version: "integer", name: "text", checksum: "character", applied_at: timestamp
  }, { primaryKey: ["version"], defaults: { applied_at: "now()" } })]
};

export const CORE_HOUSEHOLD_SCHEMA_V1: MigrationSchemaContract = {
  tables: [
    defineSchemaTable("monura_identities", {
      id: "uuid", issuer: "text", subject: "text", is_active: "boolean",
      is_instance_admin: "boolean", created_at: timestamp
    }, { primaryKey: ["id"], defaults: { is_active: "true", is_instance_admin: "false", created_at: "now()" } }),
    defineSchemaTable("monura_households", {
      id: "uuid", name: "text", is_active: "boolean", created_at: timestamp
    }, { primaryKey: ["id"], defaults: { is_active: "true", created_at: "now()" } }),
    defineSchemaTable("monura_household_memberships", {
      household_id: "uuid", identity_id: "uuid", is_active: "boolean", created_at: timestamp
    }, { primaryKey: ["household_id", "identity_id"], defaults: { is_active: "true", created_at: "now()" } }),
    defineSchemaTable("monura_household_modules", {
      household_id: "uuid", module_id: "text", is_enabled: "boolean", created_at: timestamp
    }, { primaryKey: ["household_id", "module_id"], defaults: { is_enabled: "true", created_at: "now()" } }),
    defineSchemaTable("monura_household_audit", {
      id: "uuid", household_id: "uuid", actor_identity_id: "uuid", action: "text",
      details: "jsonb", created_at: timestamp
    }, {
      primaryKey: ["id"], nullable: ["household_id", "actor_identity_id"],
      defaults: { details: "'{}'::jsonb", created_at: "now()" }
    }),
    defineSchemaTable("monura_legacy_household", {
      singleton_id: "integer", household_id: "uuid", confirmed_at: timestamp
    }, { primaryKey: ["singleton_id"], defaults: { confirmed_at: "now()" } })
  ],
  foreignKeys: [
    ...["monura_household_memberships", "monura_household_modules", "monura_household_audit", "monura_legacy_household"].map(table => ({
      table, column: "household_id", referencedTable: "monura_households", referencedColumn: "id", deleteRule: "RESTRICT" as const
    })),
    { table: "monura_household_memberships", column: "identity_id", referencedTable: "monura_identities", referencedColumn: "id", deleteRule: "RESTRICT" },
    { table: "monura_household_audit", column: "actor_identity_id", referencedTable: "monura_identities", referencedColumn: "id", deleteRule: "RESTRICT" }
  ],
  indexes: [
    { name: "idx_monura_identities_issuer_subject", table: "monura_identities", unique: true, definitionIncludes: ["issuer", "subject"] },
    { name: "idx_monura_memberships_identity", table: "monura_household_memberships", unique: false, definitionIncludes: ["identity_id", "household_id"] },
    { name: "idx_monura_audit_household_created", table: "monura_household_audit", unique: false, definitionIncludes: ["household_id", "created_at"] }
  ]
};
