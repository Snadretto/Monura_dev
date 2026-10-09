import type { ModuleMigration } from "@/lib/server/db";
import { defineHouseholdMigrationV1 } from "@/lib/server/households/migration-v1";
import { canonicalMigrationPayload } from "@/lib/server/module-migration";
import { BUDGET_SCHEMA_V1, BUDGET_SCHEMA_V2, BUDGET_SCHEMA_V3 } from "@/lib/server/modules/budget/schema-contracts";

// Frozen Budget v5 definition. The historical v4 data program remains unchanged.
const schemas = [BUDGET_SCHEMA_V1, BUDGET_SCHEMA_V2, BUDGET_SCHEMA_V3];
const tables = schemas.flatMap(schema => schema.tables.map(table => table.name));
const references = schemas.flatMap(schema => schema.foreignKeys ?? []).map(key => ({
  table: key.table, columns: ["household_id", key.column], parent: key.referencedTable,
  parentColumns: ["household_id", key.referencedColumn], deleteRule: key.deleteRule === "CASCADE" ? "c" : key.deleteRule === "SET NULL" ? "n" : "r",
  column: key.column, action: key.deleteRule, historical: true
}));
// The historical receipt back-reference had no FK; protect it as well.
references.push({ table: "budget_receipts", columns: ["household_id", "transaction_id"], parent: "budget_transactions",
  parentColumns: ["household_id", "id"], deleteRule: "n", column: "transaction_id", action: "SET NULL", historical: false });

const conversion = defineHouseholdMigrationV1({
  moduleId: "budget", version: 5, name: "isolate-budget-by-household", checksum: "7253c72731512de700efddb7ce59b8aa5086dcfbe9095a72835abea30429c397",
  tables,
  statements: [
    ...tables.flatMap(table => [
      `ALTER TABLE ${table} ADD COLUMN household_id UUID`,
      `UPDATE ${table} SET household_id = $1 WHERE household_id IS NULL`,
      `ALTER TABLE ${table} ALTER COLUMN household_id SET NOT NULL`,
      `ALTER TABLE ${table} ADD CONSTRAINT ${table}_household_fkey FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT`,
      `CREATE INDEX idx_${table}_household ON ${table}(household_id)`,
      ...(table === "budget_settings" ? [] : [`ALTER TABLE ${table} ADD CONSTRAINT ${table}_household_id_unique UNIQUE (household_id, id)`])
    ]),
    "ALTER TABLE budget_settings DROP CONSTRAINT budget_settings_pkey",
    "ALTER TABLE budget_settings ADD CONSTRAINT budget_settings_pkey PRIMARY KEY (household_id, key)",
    ...schemas.flatMap(schema => schema.indexes ?? []).filter(index => index.unique).flatMap(index => [
      `DROP INDEX ${index.name}`,
      `CREATE UNIQUE INDEX ${index.name} ON ${index.table}(household_id, ${index.definitionIncludes.join(", ")})`
    ]),
    ...references.flatMap(key => [
      ...(key.historical ? [`ALTER TABLE ${key.table} DROP CONSTRAINT ${key.table}_${key.column}_fkey`] : []),
      `ALTER TABLE ${key.table} ADD CONSTRAINT ${key.table}_${key.column}_household_fkey FOREIGN KEY (household_id, ${key.column}) REFERENCES ${key.parent}(household_id, id) ON DELETE ${key.action}${key.action === "SET NULL" ? ` (${key.column})` : ""}`
    ])
  ],
  references,
  contract: {
    tables: schemas.flatMap(schema => schema.tables).map(table => ({ ...table,
      columns: [...table.columns, ["household_id", "uuid", false] as const],
      ...(table.name === "budget_settings" ? { primaryKey: ["household_id", "key"] } : {}) })),
    indexes: [...schemas.flatMap(schema => schema.indexes ?? []).map(index => index.unique
      ? { ...index, definitionIncludes: ["household_id", ...index.definitionIncludes] } : index),
      ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] }))]
  }
});

const lock = `LOCK TABLE ${tables.map(table => `"${table}"`).join(", ")} IN ACCESS EXCLUSIVE MODE`;
const anchor = "SELECT household_id FROM monura_legacy_household WHERE singleton_id = 1 FOR SHARE";
// v4 writes these even on a fresh empty installation. Its ledger now owns their
// completion. Without an anchor, discard only these exact technical markers;
// custom settings and every domain row still require explicit legacy ownership.
const retireEmptyBootstrapMarkers = `DELETE FROM budget_settings WHERE (key, value) IN (
  ('budget_rules_version', '2'), ('budget_period_label_version', '2'),
  ('budget_recommended_category_defaults_version', '2'),
  ('budget_category_rollups_version', '1'), ('budget_reserve_account_direction_version', '1')
)`;
export const BUDGET_HOUSEHOLD_MIGRATION: ModuleMigration = {
  ...conversion,
  checksum: "7253c72731512de700efddb7ce59b8aa5086dcfbe9095a72835abea30429c397",
  payload: canonicalMigrationPayload({ format: "monura/budget-household/v5", lock, anchor,
    withoutAnchor: retireEmptyBootstrapMarkers, conversion: conversion.payload }),
  async up(database) {
    await database.query(lock);
    if (!(await database.query(anchor)).rows.length) await database.query(retireEmptyBootstrapMarkers);
    await conversion.up(database);
  }
};
