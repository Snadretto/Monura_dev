import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { householdBoundaryExpression, householdPolicyStatements } from "@/lib/server/households/policy-sql";
import { PLANNING_RECIPE_MIGRATION } from "./recipe-migration";

const tables = ["planning_meals", "planning_meal_ingredients", "planning_procurement_runs"] as const;
const statements = [
  `CREATE TABLE planning_meals (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    recipe_id UUID NOT NULL, scheduled_on DATE NOT NULL, target_servings NUMERIC(7,3) NOT NULL,
    recipe_revision INTEGER NOT NULL, snapshot_version INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL, base_servings NUMERIC(7,3) NOT NULL, instructions TEXT NOT NULL DEFAULT '', source_url TEXT,
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CONSTRAINT planning_meals_recipe_fkey FOREIGN KEY (household_id, recipe_id) REFERENCES planning_recipes(household_id,id) ON DELETE RESTRICT,
    CONSTRAINT planning_meals_date_valid CHECK (scheduled_on >= DATE '1900-01-01' AND scheduled_on <= DATE '9999-12-31'),
    CONSTRAINT planning_meals_target_valid CHECK (target_servings > 0 AND target_servings <= 1000),
    CONSTRAINT planning_meals_base_valid CHECK (base_servings > 0 AND base_servings <= 1000),
    CONSTRAINT planning_meals_revisions_valid CHECK (recipe_revision > 0 AND revision > 0 AND snapshot_version = 1),
    CONSTRAINT planning_meals_title_valid CHECK (length(btrim(title)) BETWEEN 1 AND 120),
    CONSTRAINT planning_meals_instructions_valid CHECK (length(instructions) <= 20000),
    CONSTRAINT planning_meals_source_valid CHECK (source_url IS NULL OR length(source_url) <= 2048),
    UNIQUE (household_id,id)
  )`,
  "CREATE INDEX idx_planning_meals_schedule ON planning_meals(household_id,scheduled_on,created_at,id)",
  `CREATE TABLE planning_meal_ingredients (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    meal_id UUID NOT NULL, recipe_ingredient_id UUID NOT NULL, ingredient_id UUID NOT NULL, dimension TEXT NOT NULL,
    ingredient_name TEXT NOT NULL, sort_order INTEGER NOT NULL, quantity NUMERIC(10,3), unit TEXT, note TEXT NOT NULL DEFAULT '',
    CONSTRAINT planning_meal_ingredients_meal_fkey FOREIGN KEY (household_id,meal_id) REFERENCES planning_meals(household_id,id) ON DELETE CASCADE,
    CONSTRAINT planning_meal_ingredients_ingredient_fkey FOREIGN KEY (household_id,ingredient_id,dimension)
      REFERENCES planning_ingredients(household_id,id,dimension) ON DELETE RESTRICT,
    CONSTRAINT planning_meal_ingredients_order_valid CHECK (sort_order BETWEEN 0 AND 199),
    CONSTRAINT planning_meal_ingredients_name_valid CHECK (length(btrim(ingredient_name)) BETWEEN 1 AND 120),
    CONSTRAINT planning_meal_ingredients_note_valid CHECK (length(note) <= 1000),
    CONSTRAINT planning_meal_ingredients_quantity_valid CHECK (
      (quantity IS NULL AND unit IS NULL AND length(btrim(note)) > 0) OR
      (quantity IS NOT NULL AND quantity > 0 AND quantity <= 1000000 AND unit IS NOT NULL AND
        ((dimension = 'mass' AND unit IN ('g','kg')) OR (dimension = 'volume' AND unit IN ('ml','l')) OR (dimension = 'count' AND unit = 'pcs')))),
    CONSTRAINT planning_meal_ingredients_order_unique UNIQUE (household_id,meal_id,sort_order)
  )`,
  "CREATE INDEX idx_planning_meal_ingredients_ingredient ON planning_meal_ingredients(household_id,ingredient_id)",
  `CREATE TABLE planning_procurement_runs (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    start_on DATE NOT NULL, end_on DATE NOT NULL, shopping_list_id INTEGER, status TEXT NOT NULL DEFAULT 'active',
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CONSTRAINT planning_procurement_runs_list_fkey FOREIGN KEY (household_id,shopping_list_id) REFERENCES shopping_lists(household_id,id) ON DELETE RESTRICT,
    CONSTRAINT planning_procurement_runs_dates_valid CHECK (start_on >= DATE '1900-01-01' AND end_on <= DATE '9999-12-31' AND end_on >= start_on AND end_on - start_on <= 365),
    CONSTRAINT planning_procurement_runs_status_valid CHECK (status IN ('active','closed','cancelled')),
    CONSTRAINT planning_procurement_runs_list_valid CHECK (status <> 'active' OR shopping_list_id IS NOT NULL),
    CONSTRAINT planning_procurement_runs_revision_valid CHECK (revision > 0), UNIQUE (household_id,id)
  )`,
  "CREATE UNIQUE INDEX idx_planning_procurement_runs_active ON planning_procurement_runs(household_id) WHERE status = 'active'",
  ...tables.map(table => `CREATE INDEX idx_${table}_household ON ${table}(household_id)`),
  ...tables.flatMap(table => householdPolicyStatements("planning", table))
];

const checks: Record<string, string> = {
  planning_meals_date_valid: "CHECK (((scheduled_on >= '1900-01-01'::date) AND (scheduled_on <= '9999-12-31'::date)))",
  planning_meals_target_valid: "CHECK (((target_servings > (0)::numeric) AND (target_servings <= (1000)::numeric)))",
  planning_meals_base_valid: "CHECK (((base_servings > (0)::numeric) AND (base_servings <= (1000)::numeric)))",
  planning_meals_revisions_valid: "CHECK (((recipe_revision > 0) AND (revision > 0) AND (snapshot_version = 1)))",
  planning_meals_title_valid: "CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 120)))",
  planning_meals_instructions_valid: "CHECK ((length(instructions) <= 20000))",
  planning_meals_source_valid: "CHECK (((source_url IS NULL) OR (length(source_url) <= 2048)))",
  planning_meal_ingredients_order_valid: "CHECK (((sort_order >= 0) AND (sort_order <= 199)))",
  planning_meal_ingredients_name_valid: "CHECK (((length(btrim(ingredient_name)) >= 1) AND (length(btrim(ingredient_name)) <= 120)))",
  planning_meal_ingredients_note_valid: "CHECK ((length(note) <= 1000))",
  planning_meal_ingredients_quantity_valid: "CHECK ((((quantity IS NULL) AND (unit IS NULL) AND (length(btrim(note)) > 0)) OR ((quantity IS NOT NULL) AND (quantity > (0)::numeric) AND (quantity <= (1000000)::numeric) AND (unit IS NOT NULL) AND (((dimension = 'mass'::text) AND (unit = ANY (ARRAY['g'::text, 'kg'::text]))) OR ((dimension = 'volume'::text) AND (unit = ANY (ARRAY['ml'::text, 'l'::text]))) OR ((dimension = 'count'::text) AND (unit = 'pcs'::text))))))",
  planning_procurement_runs_dates_valid: "CHECK (((start_on >= '1900-01-01'::date) AND (end_on <= '9999-12-31'::date) AND (end_on >= start_on) AND ((end_on - start_on) <= 365)))",
  planning_procurement_runs_status_valid: "CHECK ((status = ANY (ARRAY['active'::text, 'closed'::text, 'cancelled'::text])))",
  planning_procurement_runs_list_valid: "CHECK (((status <> 'active'::text) OR (shopping_list_id IS NOT NULL)))",
  planning_procurement_runs_revision_valid: "CHECK ((revision > 0))"
};
const indexes = [
  ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] })),
  { table: "planning_meals", name: "idx_planning_meals_schedule", unique: false, definitionIncludes: ["(household_id, scheduled_on, created_at, id)"] },
  { table: "planning_meal_ingredients", name: "idx_planning_meal_ingredients_ingredient", unique: false, definitionIncludes: ["(household_id, ingredient_id)"] },
  { table: "planning_meal_ingredients", name: "planning_meal_ingredients_order_unique", unique: true, definitionIncludes: ["(household_id, meal_id, sort_order)"] },
  { table: "planning_procurement_runs", name: "idx_planning_procurement_runs_active", unique: true, definitionIncludes: ["(household_id)", "WHERE (status = 'active'::text)"] }
];
const normalize = (value: string) => value.replace(/::text|[\s()]/g, "");

export const PLANNING_MEAL_MIGRATION = withSchemaVerification({
  ...defineSqlMigration({ version: 4, name: "add-household-meal-planning", checksum: "4105ea5bd32a2e721fab909dde2192411701a5d8eff6bda2a1a57573c77f540f", statements }),
  async verify(database, options) {
    await PLANNING_RECIPE_MIGRATION.verify?.(database, options);
    if (!options.schemaValidation) return;
    const policies = (await database.query<{
      name: string; enabled: boolean; forced: boolean; permissive: boolean; command: string; public_policy: boolean; read: string; write: string;
    }>(`SELECT c.relname AS name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,
      p.polpermissive AS permissive,p.polcmd AS command,p.polroles=ARRAY[0::oid] AS public_policy,
      pg_get_expr(p.polqual,p.polrelid) AS read,pg_get_expr(p.polwithcheck,p.polrelid) AS write
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p
      ON p.polrelid=c.oid AND p.polname='monura_household_boundary'
      WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[])`, [tables])).rows;
    for (const table of tables) {
      const p = policies.find(row => row.name === table), expression = normalize(householdBoundaryExpression("planning"));
      if (!p?.enabled || !p.forced || p.permissive !== false || p.command !== "*" || !p.public_policy || normalize(p.read ?? "") !== expression || normalize(p.write ?? "") !== expression) {
        throw new Error(`Schema drift detected for planning@4: unsafe household policy on ${table}.`);
      }
    }
    const keys = (await database.query<{ name: string; definition: string; valid: boolean; same_schema: boolean }>(
      `SELECT k.conname AS name,pg_get_constraintdef(k.oid) AS definition,k.convalidated AS valid,
      c.relnamespace=p.relnamespace AS same_schema FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
      JOIN pg_class p ON p.oid=k.confrelid WHERE k.contype='f' AND c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [tables])).rows;
    const references = {
      ...Object.fromEntries(tables.map(table => [`${table}_household_id_fkey`, "FOREIGN KEY (household_id) REFERENCES monura_households(id) ON DELETE RESTRICT"])),
      planning_meals_recipe_fkey: "FOREIGN KEY (household_id, recipe_id) REFERENCES planning_recipes(household_id, id) ON DELETE RESTRICT",
      planning_meal_ingredients_meal_fkey: "FOREIGN KEY (household_id, meal_id) REFERENCES planning_meals(household_id, id) ON DELETE CASCADE",
      planning_meal_ingredients_ingredient_fkey: "FOREIGN KEY (household_id, ingredient_id, dimension) REFERENCES planning_ingredients(household_id, id, dimension) ON DELETE RESTRICT",
      planning_procurement_runs_list_fkey: "FOREIGN KEY (household_id, shopping_list_id) REFERENCES shopping_lists(household_id, id) ON DELETE RESTRICT"
    };
    if (keys.length !== Object.keys(references).length || Object.entries(references).some(([name, definition]) => !keys.some(key => key.name === name && key.valid && key.same_schema && key.definition === definition))) {
      throw new Error("Schema drift detected for planning@4: unsafe household references.");
    }
    const actualChecks = (await database.query<{ name: string; definition: string; valid: boolean }>(
      `SELECT conname AS name,pg_get_constraintdef(oid) AS definition,convalidated AS valid FROM pg_constraint
       WHERE contype='c' AND conrelid=ANY(SELECT oid FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[]))`, [tables])).rows;
    for (const [name, definition] of Object.entries(checks)) {
      if (!actualChecks.some(row => row.name === name && row.valid && row.definition.replace(/\s/g, "") === definition.replace(/\s/g, ""))) {
        throw new Error(`Schema drift detected for planning@4: missing or changed validated check ${name}.`);
      }
    }
    const actualIndexes = (await database.query<{ name: string; valid: boolean; predicate: string | null }>(
      `SELECT c.relname AS name,i.indisvalid AS valid,pg_get_expr(i.indpred,i.indrelid) AS predicate
       FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [indexes.map(index => index.name)])).rows;
    for (const index of indexes) {
      const predicate = index.name === "idx_planning_procurement_runs_active" ? "(status = 'active'::text)" : null;
      if (!actualIndexes.some(row => row.name === index.name && row.valid && row.predicate === predicate)) throw new Error(`Schema drift detected for planning@4: invalid index or predicate on ${index.name}.`);
    }
    const numbers = (await database.query<{ table_name: string; column_name: string; numeric_precision: number; numeric_scale: number }>(
      `SELECT table_name,column_name,numeric_precision,numeric_scale FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1::text[]) AND data_type='numeric'`, [tables])).rows;
    for (const [table, column, precision] of [["planning_meals", "base_servings", 7], ["planning_meals", "target_servings", 7], ["planning_meal_ingredients", "quantity", 10]] as const) {
      if (!numbers.some(row => row.table_name === table && row.column_name === column && row.numeric_precision === precision && row.numeric_scale === 3)) throw new Error("Schema drift detected for planning@4: quantity precision differs.");
    }
  }
}, "planning@4", {
  tables: [
    defineSchemaTable("planning_meals", { id: "uuid", household_id: "uuid", recipe_id: "uuid", scheduled_on: "date", target_servings: "numeric", recipe_revision: "integer", snapshot_version: "integer",
      title: "text", base_servings: "numeric", instructions: "text", source_url: "text", revision: "integer", created_at: "text", updated_at: "text" },
    { primaryKey: ["id"], nullable: ["source_url"], defaults: { snapshot_version: "1", revision: "1", instructions: "''::text" } }),
    defineSchemaTable("planning_meal_ingredients", { id: "uuid", household_id: "uuid", meal_id: "uuid", recipe_ingredient_id: "uuid", ingredient_id: "uuid", dimension: "text",
      ingredient_name: "text", sort_order: "integer", quantity: "numeric", unit: "text", note: "text" },
    { primaryKey: ["id"], nullable: ["quantity", "unit"], defaults: { note: "''::text" } }),
    defineSchemaTable("planning_procurement_runs", { id: "uuid", household_id: "uuid", start_on: "date", end_on: "date", shopping_list_id: "integer", status: "text", revision: "integer", created_at: "text", updated_at: "text" },
    { primaryKey: ["id"], nullable: ["shopping_list_id"], defaults: { status: "'active'::text", revision: "1" } })
  ], indexes
});
