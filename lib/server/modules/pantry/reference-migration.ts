import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { PANTRY_SCHEMA_V2 } from "./schema-contracts";
import { householdBoundaryExpression } from "@/lib/server/households/policy-sql";

const tables = ["items", "zones", "pantry_standard_items"];
const body = "BEGIN IF NEW.reference_id IS DISTINCT FROM OLD.reference_id THEN RAISE EXCEPTION 'Pantry reference identity is immutable' USING ERRCODE='23514'; END IF; RETURN NEW; END";
const statements = [
  "ALTER TABLE pantry_standard_items ADD COLUMN reference_id UUID NOT NULL DEFAULT gen_random_uuid()",
  "CREATE UNIQUE INDEX idx_pantry_standard_items_reference ON pantry_standard_items(reference_id)",
  `CREATE OR REPLACE FUNCTION monura_pantry_reference_immutable() RETURNS trigger LANGUAGE plpgsql AS $$${body}$$`,
  "CREATE TRIGGER monura_pantry_reference_immutable BEFORE UPDATE OF reference_id ON pantry_standard_items FOR EACH ROW EXECUTE FUNCTION monura_pantry_reference_immutable()"
];
const normalize = (value: string) => value.replace(/::text|[\s()]/g, "");
export const PANTRY_REFERENCE_MIGRATION = withSchemaVerification({
  ...defineSqlMigration({ version: 4, name: "add-stable-pantry-references", checksum: "55deb0baa493bcb403704288f875ef3d4c0a91477d2e6e751b1e5f450f4966c9", statements }),
  async verify(database, options) {
    if (!options.schemaValidation) return;
    const policies = (await database.query<{ name: string; enabled: boolean; forced: boolean; permissive: boolean; command: string; public_policy: boolean; read: string; write: string }>(
      `SELECT c.relname AS name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,p.polpermissive AS permissive,
       p.polcmd AS command,p.polroles=ARRAY[0::oid] AS public_policy,pg_get_expr(p.polqual,p.polrelid) AS read,pg_get_expr(p.polwithcheck,p.polrelid) AS write
       FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='monura_household_boundary'
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [tables])).rows;
    for (const table of tables) {
      const p = policies.find(row => row.name === table), expression = normalize(householdBoundaryExpression("pantry"));
      if (!p?.enabled || !p.forced || p.permissive !== false || p.command !== "*" || !p.public_policy || normalize(p.read ?? "") !== expression || normalize(p.write ?? "") !== expression) throw new Error(`Schema drift detected for pantry@4: unsafe household policy on ${table}.`);
    }
    const references = (await database.query<{ name: string; parent: string; definition: string; valid: boolean; same_schema: boolean }>(
      `SELECT c.relname AS name,p.relname AS parent,pg_get_constraintdef(k.oid) AS definition,k.convalidated AS valid,c.relnamespace=p.relnamespace AS same_schema
       FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
       WHERE k.contype='f' AND c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [tables])).rows;
    const expected = [...tables.map(name => ({ name, definition: "FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT" })),
      { name: "items", definition: "FOREIGN KEY (household_id, standard_item_id) REFERENCES pantry_standard_items(household_id, id) ON DELETE RESTRICT" }];
    if (references.length !== expected.length || expected.some(reference => !references.some(row => row.name === reference.name && row.definition === reference.definition && row.valid && row.same_schema))) throw new Error("Schema drift detected for pantry@4: unsafe household references.");
    const indexes = (await database.query<{ name: string; valid: boolean; predicate: string | null }>(
      `SELECT c.relname AS name,i.indisvalid AS valid,pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [["idx_pantry_standard_items_reference", "idx_zones_name_lower_unique", "idx_pantry_standard_items_name_lower_unique", "idx_items_standard_item_id", ...tables.map(table => `idx_${table}_household`)]] )).rows;
    if (indexes.length !== 7 || indexes.some(index => !index.valid || index.predicate !== null)) throw new Error("Schema drift detected for pantry@4: invalid index or predicate.");
    const trigger = (await database.query<{ definition: string; enabled: string; body: string; security_definer: boolean; language: string; same_schema: boolean }>(
      `SELECT replace(pg_get_triggerdef(t.oid),quote_ident(current_schema())||'.','') AS definition,t.tgenabled AS enabled,p.prosrc AS body,p.prosecdef AS security_definer,l.lanname AS language,p.pronamespace=c.relnamespace AS same_schema
       FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_language l ON l.oid=p.prolang
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname='pantry_standard_items' AND t.tgname='monura_pantry_reference_immutable'`)).rows[0];
    const expectedTrigger = "CREATE TRIGGER monura_pantry_reference_immutable BEFORE UPDATE OF reference_id ON pantry_standard_items FOR EACH ROW EXECUTE FUNCTION monura_pantry_reference_immutable()";
    // PG qualifies the relation/function when the schema isn't on search_path.
    if (!trigger || !["O", "A"].includes(trigger.enabled) || trigger.body !== body || trigger.security_definer || trigger.language !== "plpgsql" || !trigger.same_schema || trigger.definition !== expectedTrigger) throw new Error("Schema drift detected for pantry@4: unsafe immutable-reference trigger.");
  }
}, "pantry@4", {
  tables: PANTRY_SCHEMA_V2.tables.map(table => defineSchemaTable(table.name, {
    ...Object.fromEntries(table.columns.map(([name, type]) => [name, type])), household_id: "uuid", ...(table.name === "pantry_standard_items" ? { reference_id: "uuid" } : {})
  }, { primaryKey: table.primaryKey, nullable: table.columns.filter(([, , nullable]) => nullable).map(([name]) => name),
    defaults: { ...table.defaults, ...(table.name === "pantry_standard_items" ? { reference_id: "gen_random_uuid()" } : {}) } })),
  indexes: [...PANTRY_SCHEMA_V2.indexes!.map(index => index.unique ? { ...index, definitionIncludes: ["household_id", ...index.definitionIncludes] } : index),
    ...tables.map(table => ({ name: `idx_${table}_household`, table, unique: false, definitionIncludes: ["household_id"] })),
    { name: "idx_pantry_standard_items_reference", table: "pantry_standard_items", unique: true, definitionIncludes: ["(reference_id)"] }]
});
