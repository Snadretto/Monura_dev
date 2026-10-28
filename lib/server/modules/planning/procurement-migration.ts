import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { householdBoundaryExpression, householdPolicyStatements } from "@/lib/server/households/policy-sql";
import { PLANNING_MEAL_MIGRATION } from "./meal-migration";
import { PLANNING_SCHEMA_V1 } from "./schema-contracts";

const statements = [
  "ALTER TABLE shopping_list_items ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'",
  "ALTER TABLE shopping_list_items ADD COLUMN run_id UUID",
  "ALTER TABLE shopping_list_items ADD COLUMN ingredient_id UUID",
  "ALTER TABLE shopping_list_items ADD COLUMN structured_quantity NUMERIC(16,3)",
  "ALTER TABLE shopping_list_items ADD COLUMN provenance JSONB NOT NULL DEFAULT '[]'::jsonb",
  "ALTER TABLE shopping_list_items ADD COLUMN purchase_generation UUID",
  "ALTER TABLE shopping_list_items ADD CONSTRAINT shopping_items_run_fkey FOREIGN KEY (household_id,run_id) REFERENCES planning_procurement_runs(household_id,id) ON DELETE RESTRICT",
  "ALTER TABLE shopping_list_items ADD CONSTRAINT shopping_items_ingredient_fkey FOREIGN KEY (household_id,ingredient_id) REFERENCES planning_ingredients(household_id,id) ON DELETE RESTRICT",
  `ALTER TABLE shopping_list_items ADD CONSTRAINT shopping_items_origin_valid CHECK (
    (source='manual' AND run_id IS NULL AND ingredient_id IS NULL AND structured_quantity IS NULL AND purchase_generation IS NULL AND provenance='[]'::jsonb) OR
    (source='recipe_run' AND run_id IS NOT NULL AND ingredient_id IS NOT NULL AND structured_quantity IS NOT NULL AND
      structured_quantity>0 AND structured_quantity<=1000000000000 AND unit IN ('g','ml','pcs') AND jsonb_typeof(provenance)='array' AND
      ((is_checked AND purchase_generation IS NOT NULL) OR (NOT is_checked AND purchase_generation IS NULL))))`,
  "CREATE UNIQUE INDEX idx_shopping_items_open_generated ON shopping_list_items(household_id,run_id,ingredient_id) WHERE source='recipe_run' AND NOT is_checked",
  "CREATE INDEX idx_shopping_items_run ON shopping_list_items(household_id,run_id)",
  `CREATE TABLE planning_procurement_previews (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    run_id UUID NOT NULL, identity_id UUID NOT NULL,
    contract_version INTEGER NOT NULL DEFAULT 1, context_revision TEXT NOT NULL, run_revision INTEGER NOT NULL,
    input_fingerprint TEXT NOT NULL, stock_fingerprint TEXT NOT NULL,
    inputs JSONB NOT NULL, stock JSONB NOT NULL, decisions JSONB NOT NULL, result JSONB NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    confirmation_payload JSONB, confirmation JSONB, confirmed_at TEXT,
    CONSTRAINT planning_previews_run_fkey FOREIGN KEY (household_id,run_id) REFERENCES planning_procurement_runs(household_id,id) ON DELETE RESTRICT,
    CONSTRAINT planning_previews_version_valid CHECK (contract_version=1 AND run_revision>0),
    CONSTRAINT planning_previews_fingerprints_valid CHECK (length(input_fingerprint)=64 AND length(stock_fingerprint)=64),
    CONSTRAINT planning_previews_confirmation_valid CHECK (
      (confirmation_payload IS NULL AND confirmation IS NULL AND confirmed_at IS NULL) OR
      (confirmation_payload IS NOT NULL AND confirmation IS NOT NULL AND confirmed_at IS NOT NULL)),
    UNIQUE(household_id,id)
  )`,
  "CREATE INDEX idx_planning_procurement_previews_household ON planning_procurement_previews(household_id)",
  "CREATE INDEX idx_planning_procurement_previews_run ON planning_procurement_previews(household_id,run_id)",
  ...householdPolicyStatements("planning", "planning_procurement_previews"),
  `CREATE OR REPLACE FUNCTION monura_planning_preview_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Procurement previews are immutable' USING ERRCODE='23514'; END IF;
      IF OLD.confirmation IS NOT NULL OR
        (to_jsonb(NEW)-'confirmation_payload'-'confirmation'-'confirmed_at') IS DISTINCT FROM
        (to_jsonb(OLD)-'confirmation_payload'-'confirmation'-'confirmed_at') THEN
        RAISE EXCEPTION 'Procurement previews are immutable' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$`,
  "CREATE TRIGGER monura_planning_preview_immutable BEFORE UPDATE OR DELETE ON planning_procurement_previews FOR EACH ROW EXECUTE FUNCTION monura_planning_preview_immutable()"
];
const normalize = (value: string) => value.replace(/::text|[\s()]/g, "");
const migration = defineSqlMigration({ version: 5, name: "add-procurement-previews-and-shopping-origin", checksum: "bed01c063d1d440faab173ad708c23b8f9d416ce300224e3540e484a40c34d3d", statements });

const CHECKS: Record<string, string> = {
  "planning_previews_confirmation_valid": "CHECK ((((confirmation_payload IS NULL) AND (confirmation IS NULL) AND (confirmed_at IS NULL)) OR ((confirmation_payload IS NOT NULL) AND (confirmation IS NOT NULL) AND (confirmed_at IS NOT NULL))))",
  "planning_previews_fingerprints_valid": "CHECK (((length(input_fingerprint) = 64) AND (length(stock_fingerprint) = 64)))",
  "planning_previews_version_valid": "CHECK (((contract_version = 1) AND (run_revision > 0)))",
  "shopping_items_origin_valid": "CHECK ((((source = 'manual'::text) AND (run_id IS NULL) AND (ingredient_id IS NULL) AND (structured_quantity IS NULL) AND (purchase_generation IS NULL) AND (provenance = '[]'::jsonb)) OR ((source = 'recipe_run'::text) AND (run_id IS NOT NULL) AND (ingredient_id IS NOT NULL) AND (structured_quantity IS NOT NULL) AND (structured_quantity > (0)::numeric) AND (structured_quantity <= ('1000000000000'::bigint)::numeric) AND (unit = ANY (ARRAY['g'::text, 'ml'::text, 'pcs'::text])) AND (jsonb_typeof(provenance) = 'array'::text) AND ((is_checked AND (purchase_generation IS NOT NULL)) OR ((NOT is_checked) AND (purchase_generation IS NULL))))))"
};
const INDEXES = [
  { table: "shopping_list_items", name: "idx_shopping_items_open_generated", unique: true, definitionIncludes: ["(household_id, run_id, ingredient_id)", "WHERE ((source = 'recipe_run'::text) AND (NOT is_checked))"] },
  { table: "shopping_list_items", name: "idx_shopping_items_run", unique: false, definitionIncludes: ["(household_id, run_id)"] },
  { table: "planning_procurement_previews", name: "idx_planning_procurement_previews_household", unique: false, definitionIncludes: ["household_id"] },
  { table: "planning_procurement_previews", name: "idx_planning_procurement_previews_run", unique: false, definitionIncludes: ["(household_id, run_id)"] }
];

export const PLANNING_PROCUREMENT_MIGRATION = withSchemaVerification({
  ...migration,
  async verify(database, options) {
    await PLANNING_MEAL_MIGRATION.verify?.(database, options);
    if (!options.schemaValidation) return;
    const policy = (await database.query<{ enabled: boolean; forced: boolean; permissive: boolean; command: string; public_policy: boolean; read: string; write: string }>(
      `SELECT c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,p.polpermissive AS permissive,p.polcmd AS command,
        p.polroles=ARRAY[0::oid] AS public_policy,pg_get_expr(p.polqual,p.polrelid) AS read,pg_get_expr(p.polwithcheck,p.polrelid) AS write
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='monura_household_boundary'
       WHERE n.nspname=current_schema() AND c.relname='planning_procurement_previews'`)).rows[0];
    const expression = normalize(householdBoundaryExpression("planning"));
    if (!policy?.enabled || !policy.forced || policy.permissive !== false || policy.command !== "*" || !policy.public_policy || normalize(policy.read ?? "") !== expression || normalize(policy.write ?? "") !== expression) throw new Error("Schema drift detected for planning@5: unsafe household policy.");
    const keys = (await database.query<{ name: string; definition: string; valid: boolean; same_schema: boolean }>(
      `SELECT k.conname AS name,pg_get_constraintdef(k.oid) AS definition,k.convalidated AS valid,c.relnamespace=p.relnamespace AS same_schema
       FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
       WHERE k.contype='f' AND c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [["shopping_list_items", "planning_procurement_previews"]])).rows;
    const references = {
      shopping_list_items_household_fkey: "FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT",
      shopping_list_items_household_list_fkey: "FOREIGN KEY (household_id, shopping_list_id) REFERENCES shopping_lists(household_id, id) ON DELETE CASCADE",
      shopping_items_run_fkey: "FOREIGN KEY (household_id, run_id) REFERENCES planning_procurement_runs(household_id, id) ON DELETE RESTRICT",
      shopping_items_ingredient_fkey: "FOREIGN KEY (household_id, ingredient_id) REFERENCES planning_ingredients(household_id, id) ON DELETE RESTRICT",
      planning_procurement_previews_household_id_fkey: "FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT",
      planning_previews_run_fkey: "FOREIGN KEY (household_id, run_id) REFERENCES planning_procurement_runs(household_id, id) ON DELETE RESTRICT"
    };
    if (keys.length !== Object.keys(references).length || Object.entries(references).some(([name, definition]) => !keys.some(key => key.name === name && key.valid && key.same_schema && key.definition === definition))) throw new Error("Schema drift detected for planning@5: unsafe household references.");
    const checks = (await database.query<{ name: string; definition: string; valid: boolean }>(
      `SELECT conname AS name,pg_get_constraintdef(oid) AS definition,convalidated AS valid FROM pg_constraint
       WHERE contype='c' AND conrelid=ANY(SELECT oid FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[]))`, [["shopping_list_items", "planning_procurement_previews"]])).rows;
    // Exact PostgreSQL catalog definitions (including all origin/nullable branches).
    for (const [name, definition] of Object.entries(CHECKS)) if (!checks.some(check => check.name === name && check.valid && check.definition.replace(/\s/g, "") === definition.replace(/\s/g, ""))) throw new Error(`Schema drift detected for planning@5: changed validated check ${name}.`);
    const indexes = (await database.query<{ name: string; valid: boolean; predicate: string | null }>(
      `SELECT c.relname AS name,i.indisvalid AS valid,pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [INDEXES.map(index => index.name)])).rows;
    for (const index of INDEXES) if (!indexes.some(row => row.name === index.name && row.valid && row.predicate === (index.name === "idx_shopping_items_open_generated" ? "((source = 'recipe_run'::text) AND (NOT is_checked))" : null))) throw new Error("Schema drift detected for planning@5: invalid index or predicate.");
    const precision = (await database.query<{ numeric_precision: number; numeric_scale: number }>("SELECT numeric_precision,numeric_scale FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='shopping_list_items' AND column_name='structured_quantity'")).rows[0];
    if (precision?.numeric_precision !== 16 || precision.numeric_scale !== 3) throw new Error("Schema drift detected for planning@5: quantity precision differs.");
    const trigger = (await database.query<{ enabled: string; definition: string; body: string; definer: boolean; same_schema: boolean; language: string }>(
      `SELECT t.tgenabled AS enabled,replace(pg_get_triggerdef(t.oid),quote_ident(current_schema())||'.','') AS definition,p.prosrc AS body,p.prosecdef AS definer,
       p.pronamespace=c.relnamespace AS same_schema,l.lanname AS language FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_language l ON l.oid=p.prolang
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname='planning_procurement_previews' AND t.tgname='monura_planning_preview_immutable'`)).rows[0];
    const body = statements.find(sql => sql.startsWith("CREATE OR REPLACE FUNCTION"))!.split("$$")[1].trim();
    if (!trigger || !["O", "A"].includes(trigger.enabled) || trigger.definer || !trigger.same_schema || trigger.language !== "plpgsql" || trigger.body.trim() !== body || trigger.definition !== "CREATE TRIGGER monura_planning_preview_immutable BEFORE DELETE OR UPDATE ON planning_procurement_previews FOR EACH ROW EXECUTE FUNCTION monura_planning_preview_immutable()") throw new Error("Schema drift detected for planning@5: unsafe immutable-preview trigger.");
  }
}, "planning@5", {
  tables: [
    { ...PLANNING_SCHEMA_V1.tables[1], optionalColumns: [], columns: [...PLANNING_SCHEMA_V1.tables[1].columns, ["household_id", "uuid", false], ...PLANNING_SCHEMA_V1.tables[1].optionalColumns!],
      defaults: { ...PLANNING_SCHEMA_V1.tables[1].defaults, source: "'manual'::text", provenance: "'[]'::jsonb" } },
    defineSchemaTable("planning_procurement_previews", { id: "uuid", household_id: "uuid", run_id: "uuid", identity_id: "uuid", contract_version: "integer", context_revision: "text", run_revision: "integer",
      input_fingerprint: "text", stock_fingerprint: "text", inputs: "jsonb", stock: "jsonb", decisions: "jsonb", result: "jsonb", created_at: "text", expires_at: "text", confirmation_payload: "jsonb", confirmation: "jsonb", confirmed_at: "text" },
    { primaryKey: ["id"], nullable: ["confirmation_payload", "confirmation", "confirmed_at"], defaults: { contract_version: "1" } })
  ], indexes: INDEXES
});
