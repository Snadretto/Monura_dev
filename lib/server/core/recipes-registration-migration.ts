import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import { CORE_HOUSEHOLD_SCHEMA_V1 } from "./schema-contracts";

const statements = [
  "ALTER TABLE monura_household_modules DROP CONSTRAINT monura_household_modules_module_id_check",
  "ALTER TABLE monura_household_modules ADD CONSTRAINT monura_household_modules_module_id_check CHECK (module_id IN ('pantry', 'planning', 'budget', 'vehicles', 'recipes'))"
];
const migration = defineSqlMigration({ version: 2, name: "register-recipes-household-module", checksum: "a80b263bb47b6dee233061d3f1c0ff448ff83197ac8592383263d9ded7e2a396", statements });
const checks = {
  monura_identities_issuer_check: "CHECK ((issuer <> ''::text))",
  monura_identities_subject_check: "CHECK ((subject <> ''::text))",
  monura_households_name_check: "CHECK ((name <> ''::text))",
  monura_household_modules_module_id_check: "CHECK ((module_id = ANY (ARRAY['pantry'::text, 'planning'::text, 'budget'::text, 'vehicles'::text, 'recipes'::text])))",
  monura_household_audit_action_check: "CHECK ((action <> ''::text))",
  monura_legacy_household_singleton_id_check: "CHECK ((singleton_id = 1))"
};

// Preserve every v1 column/default/PK/FK/index contract. Check all historical
// Core predicates too, with only the explicitly superseded module set widened.
export const CORE_RECIPES_REGISTRATION_MIGRATION = withSchemaVerification({
  ...migration,
  async verify(database, options) {
    if (!options.schemaValidation) return;
    const result = await database.query<{ name: string; definition: string; valid: boolean }>(
      `SELECT k.conname AS name,pg_get_constraintdef(k.oid) AS definition,k.convalidated AS valid
       FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
       WHERE k.contype='c' AND c.relnamespace=current_schema()::regnamespace
         AND c.relname=ANY($1::text[])`, [CORE_HOUSEHOLD_SCHEMA_V1.tables.map(table => table.name)]);
    const normalize = (value: string) => value.replace(/\s/g, "");
    if (result.rows.length !== Object.keys(checks).length || Object.entries(checks).some(([name, definition]) =>
      !result.rows.some(row => row.name === name && row.valid && normalize(row.definition) === normalize(definition)))) {
      throw new Error("Schema drift detected for core@2: changed household or module check constraints.");
    }
  }
}, "core@2", CORE_HOUSEHOLD_SCHEMA_V1);
