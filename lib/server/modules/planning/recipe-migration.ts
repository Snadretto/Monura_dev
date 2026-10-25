import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { householdBoundaryExpression, householdPolicyStatements } from "@/lib/server/households/policy-sql";
import { PLANNING_HOUSEHOLD_MIGRATION } from "@/lib/server/modules/planning/household-migration";

const tables = ["planning_ingredients", "planning_recipes", "planning_recipe_ingredients"] as const;
const statements = [
  `CREATE TABLE planning_ingredients (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    name TEXT NOT NULL, unit TEXT NOT NULL, dimension TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, pantry_standard_item_id INTEGER, pantry_reference_id UUID,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CONSTRAINT planning_ingredients_name_valid CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    CONSTRAINT planning_ingredients_revision_valid CHECK (revision > 0),
    CONSTRAINT planning_ingredients_unit_valid CHECK (
      (dimension = 'mass' AND unit IN ('g', 'kg')) OR
      (dimension = 'volume' AND unit IN ('ml', 'l')) OR (dimension = 'count' AND unit = 'pcs')),
    CONSTRAINT planning_ingredients_pantry_pair_valid CHECK (
      (pantry_standard_item_id IS NULL AND pantry_reference_id IS NULL) OR
      (pantry_standard_item_id IS NOT NULL AND pantry_standard_item_id > 0 AND pantry_reference_id IS NOT NULL)),
    UNIQUE (household_id, id), UNIQUE (household_id, id, dimension)
  )`,
  "CREATE UNIQUE INDEX idx_planning_ingredients_name ON planning_ingredients(household_id, LOWER(name))",
  "CREATE UNIQUE INDEX idx_planning_ingredients_pantry_reference ON planning_ingredients(household_id, pantry_reference_id) WHERE pantry_reference_id IS NOT NULL",
  `CREATE TABLE planning_recipes (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    title TEXT NOT NULL, base_servings NUMERIC(7,3) NOT NULL,
    instructions TEXT NOT NULL DEFAULT '', source_url TEXT, archived BOOLEAN NOT NULL DEFAULT FALSE,
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CONSTRAINT planning_recipes_title_valid CHECK (length(btrim(title)) BETWEEN 1 AND 120),
    CONSTRAINT planning_recipes_servings_valid CHECK (base_servings > 0 AND base_servings <= 1000),
    CONSTRAINT planning_recipes_instructions_valid CHECK (length(instructions) <= 20000),
    CONSTRAINT planning_recipes_source_valid CHECK (source_url IS NULL OR length(source_url) <= 2048),
    CONSTRAINT planning_recipes_revision_valid CHECK (revision > 0), UNIQUE (household_id, id)
  )`,
  "CREATE INDEX idx_planning_recipes_archive_title ON planning_recipes(household_id, archived, LOWER(title))",
  `CREATE TABLE planning_recipe_ingredients (
    id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    recipe_id UUID NOT NULL, ingredient_id UUID NOT NULL, dimension TEXT NOT NULL,
    ingredient_name TEXT NOT NULL, sort_order INTEGER NOT NULL,
    quantity NUMERIC(10,3), unit TEXT, note TEXT NOT NULL DEFAULT '',
    CONSTRAINT planning_recipe_ingredients_recipe_fkey FOREIGN KEY (household_id, recipe_id)
      REFERENCES planning_recipes(household_id, id) ON DELETE CASCADE,
    CONSTRAINT planning_recipe_ingredients_ingredient_fkey FOREIGN KEY (household_id, ingredient_id, dimension)
      REFERENCES planning_ingredients(household_id, id, dimension) ON DELETE RESTRICT,
    CONSTRAINT planning_recipe_ingredients_order_valid CHECK (sort_order BETWEEN 0 AND 199),
    CONSTRAINT planning_recipe_ingredients_name_valid CHECK (length(btrim(ingredient_name)) BETWEEN 1 AND 120),
    CONSTRAINT planning_recipe_ingredients_note_valid CHECK (length(note) <= 1000),
    CONSTRAINT planning_recipe_ingredients_quantity_valid CHECK (
      (quantity IS NULL AND unit IS NULL AND length(btrim(note)) > 0) OR
      (quantity IS NOT NULL AND quantity > 0 AND quantity <= 1000000 AND unit IS NOT NULL AND
        ((dimension = 'mass' AND unit IN ('g', 'kg')) OR
         (dimension = 'volume' AND unit IN ('ml', 'l')) OR (dimension = 'count' AND unit = 'pcs')))),
    CONSTRAINT planning_recipe_ingredients_order_unique UNIQUE (household_id, recipe_id, sort_order)
  )`,
  "CREATE INDEX idx_planning_recipe_ingredients_ingredient ON planning_recipe_ingredients(household_id, ingredient_id)",
  ...tables.map(table => `CREATE INDEX idx_${table}_household ON ${table}(household_id)`),
  ...tables.flatMap(table => householdPolicyStatements("planning", table))
];

const migration = defineSqlMigration({
  version: 3, name: "add-household-recipe-book", checksum: "a90bd9ecc796d9609c1505ae690d4af4723b330a60fd62babe1add819608f5d9", statements
});

const normalize = (value: string) => value.replace(/::text|[\s()]/g, "");

const CHECK_DEFINITIONS: Readonly<Record<string, string>> = {
  "planning_ingredients_name_valid": "CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))",
  "planning_ingredients_pantry_pair_valid": "CHECK ((((pantry_standard_item_id IS NULL) AND (pantry_reference_id IS NULL)) OR ((pantry_standard_item_id IS NOT NULL) AND (pantry_standard_item_id > 0) AND (pantry_reference_id IS NOT NULL))))",
  "planning_ingredients_revision_valid": "CHECK ((revision > 0))",
  "planning_ingredients_unit_valid": "CHECK ((((dimension = 'mass'::text) AND (unit = ANY (ARRAY['g'::text, 'kg'::text]))) OR ((dimension = 'volume'::text) AND (unit = ANY (ARRAY['ml'::text, 'l'::text]))) OR ((dimension = 'count'::text) AND (unit = 'pcs'::text))))",
  "planning_recipe_ingredients_name_valid": "CHECK (((length(btrim(ingredient_name)) >= 1) AND (length(btrim(ingredient_name)) <= 120)))",
  "planning_recipe_ingredients_note_valid": "CHECK ((length(note) <= 1000))",
  "planning_recipe_ingredients_order_valid": "CHECK (((sort_order >= 0) AND (sort_order <= 199)))",
  "planning_recipe_ingredients_quantity_valid": "CHECK ((((quantity IS NULL) AND (unit IS NULL) AND (length(btrim(note)) > 0)) OR ((quantity IS NOT NULL) AND (quantity > (0)::numeric) AND (quantity <= (1000000)::numeric) AND (unit IS NOT NULL) AND (((dimension = 'mass'::text) AND (unit = ANY (ARRAY['g'::text, 'kg'::text]))) OR ((dimension = 'volume'::text) AND (unit = ANY (ARRAY['ml'::text, 'l'::text]))) OR ((dimension = 'count'::text) AND (unit = 'pcs'::text))))))",
  "planning_recipes_instructions_valid": "CHECK ((length(instructions) <= 20000))",
  "planning_recipes_revision_valid": "CHECK ((revision > 0))",
  "planning_recipes_servings_valid": "CHECK (((base_servings > (0)::numeric) AND (base_servings <= (1000)::numeric)))",
  "planning_recipes_source_valid": "CHECK (((source_url IS NULL) OR (length(source_url) <= 2048)))",
  "planning_recipes_title_valid": "CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 120)))"
};

export const PLANNING_RECIPE_MIGRATION = withSchemaVerification({
  ...migration,
  async verify(database, options) {
    // Preserve verification of v2's shopping ownership and exact composite keys.
    await PLANNING_HOUSEHOLD_MIGRATION.verify?.(database, options);
    if (!options.schemaValidation) return;
    const policies = (await database.query<{
      name: string; enabled: boolean; forced: boolean; permissive: boolean; command: string;
      public_policy: boolean; read: string; write: string;
    }>(`SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
      p.polpermissive AS permissive, p.polcmd AS command, p.polroles = ARRAY[0::oid] AS public_policy,
      pg_get_expr(p.polqual, p.polrelid) AS read, pg_get_expr(p.polwithcheck, p.polrelid) AS write
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'monura_household_boundary'
      WHERE n.nspname = current_schema() AND c.relname = ANY($1::text[])`, [tables])).rows;
    const expression = normalize(householdBoundaryExpression("planning"));
    for (const table of tables) {
      const policy = policies.find(row => row.name === table);
      if (!policy?.enabled || !policy.forced || policy.permissive !== false || policy.command !== "*" ||
          !policy.public_policy || normalize(policy.read ?? "") !== expression || normalize(policy.write ?? "") !== expression) {
        throw new Error(`Schema drift detected for planning@3: unsafe household policy on ${table}.`);
      }
    }
    const keys = (await database.query<{
      name: string; parent: string; columns: string[]; parent_columns: string[]; valid: boolean; same_schema: boolean; delete_rule: string;
    }>(`SELECT child.relname AS name, parent.relname AS parent, k.convalidated AS valid,
      child.relnamespace = parent.relnamespace AS same_schema, k.confdeltype AS delete_rule,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,pos)
        JOIN pg_attribute a ON a.attrelid=child.oid AND a.attnum=x.num ORDER BY x.pos) AS columns,
      ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,pos)
        JOIN pg_attribute a ON a.attrelid=parent.oid AND a.attnum=x.num ORDER BY x.pos) AS parent_columns
      FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid
      JOIN pg_class parent ON parent.oid=k.confrelid JOIN pg_namespace n ON n.oid=child.relnamespace
      WHERE k.contype='f' AND n.nspname=current_schema() AND child.relname=ANY($1::text[])`, [tables])).rows;
    const expected = [
      ...tables.map(name => ({ name, parent: "monura_households", columns: ["household_id"], parent_columns: ["id"], delete_rule: "r" })),
      { name: "planning_recipe_ingredients", parent: "planning_recipes", columns: ["household_id", "recipe_id"], parent_columns: ["household_id", "id"], delete_rule: "c" },
      { name: "planning_recipe_ingredients", parent: "planning_ingredients", columns: ["household_id", "ingredient_id", "dimension"], parent_columns: ["household_id", "id", "dimension"], delete_rule: "r" }
    ];
    if (keys.length !== expected.length || expected.some(key => !keys.some(actual => actual.valid && actual.same_schema &&
      actual.name === key.name && actual.parent === key.parent && actual.delete_rule === key.delete_rule &&
      JSON.stringify(actual.columns) === JSON.stringify(key.columns) && JSON.stringify(actual.parent_columns) === JSON.stringify(key.parent_columns)))) {
      throw new Error("Schema drift detected for planning@3: unsafe household references.");
    }
    // Record exact CHECK and numeric precision contracts, not just column names.
    const checks = (await database.query<{ name: string; valid: boolean; definition: string }>(
      `SELECT conname AS name, convalidated AS valid, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint WHERE contype = 'c' AND connamespace = current_schema()::regnamespace
       AND conrelid = ANY(SELECT oid FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[]))`, [tables]
    )).rows;
    for (const [name, definition] of Object.entries(CHECK_DEFINITIONS)) {
      if (!checks.some(check => check.name === name && check.valid &&
          check.definition.replace(/\s+/g, "") === definition.replace(/\s+/g, ""))) {
        throw new Error(`Schema drift detected for planning@3: missing or changed validated check ${name}.`);
      }
    }
    const requiredIndexes = [...tables.map(table => `idx_${table}_household`),
      "idx_planning_ingredients_name", "idx_planning_ingredients_pantry_reference",
      "idx_planning_recipes_archive_title", "idx_planning_recipe_ingredients_ingredient",
      "planning_recipe_ingredients_order_unique"];
    const indexes = (await database.query<{ name: string; valid: boolean; predicate: string | null }>(
      `SELECT c.relname AS name, i.indisvalid AS valid, pg_get_expr(i.indpred,i.indrelid) AS predicate
       FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [requiredIndexes]
    )).rows;
    for (const name of requiredIndexes) {
      const expectedPredicate = name === "idx_planning_ingredients_pantry_reference" ? "(pantry_reference_id IS NOT NULL)" : null;
      if (!indexes.some(index => index.name === name && index.valid && index.predicate === expectedPredicate)) {
        throw new Error(`Schema drift detected for planning@3: invalid index or changed predicate on ${name}.`);
      }
    }
    const numeric = (await database.query<{ table_name: string; column_name: string; numeric_precision: number; numeric_scale: number }>(
      `SELECT table_name, column_name, numeric_precision, numeric_scale FROM information_schema.columns
       WHERE table_schema=current_schema() AND ((table_name='planning_recipes' AND column_name='base_servings')
         OR (table_name='planning_recipe_ingredients' AND column_name='quantity'))`
    )).rows;
    if (!numeric.some(row => row.table_name === "planning_recipes" && row.numeric_precision === 7 && row.numeric_scale === 3) ||
        !numeric.some(row => row.table_name === "planning_recipe_ingredients" && row.numeric_precision === 10 && row.numeric_scale === 3)) {
      throw new Error("Schema drift detected for planning@3: quantity precision differs.");
    }
  }
}, "planning@3", {
  tables: [
    defineSchemaTable("planning_ingredients", {
      id: "uuid", household_id: "uuid", name: "text", unit: "text", dimension: "text", revision: "integer",
      pantry_standard_item_id: "integer", pantry_reference_id: "uuid", created_at: "text", updated_at: "text"
    }, { primaryKey: ["id"], nullable: ["pantry_standard_item_id", "pantry_reference_id"], defaults: { revision: "1" } }),
    defineSchemaTable("planning_recipes", {
      id: "uuid", household_id: "uuid", title: "text", base_servings: "numeric", instructions: "text",
      source_url: "text", archived: "boolean", revision: "integer", created_at: "text", updated_at: "text"
    }, { primaryKey: ["id"], nullable: ["source_url"], defaults: { instructions: "''::text", archived: "false", revision: "1" } }),
    defineSchemaTable("planning_recipe_ingredients", {
      id: "uuid", household_id: "uuid", recipe_id: "uuid", ingredient_id: "uuid", dimension: "text",
      ingredient_name: "text", sort_order: "integer", quantity: "numeric", unit: "text", note: "text"
    }, { primaryKey: ["id"], nullable: ["quantity", "unit"], defaults: { note: "''::text" } })
  ],
  indexes: [
    ...tables.map(table => ({ table, name: `idx_${table}_household`, unique: false, definitionIncludes: ["household_id"] })),
    { table: "planning_ingredients", name: "idx_planning_ingredients_name", unique: true, definitionIncludes: ["household_id", "lower(name)"] },
    { table: "planning_ingredients", name: "idx_planning_ingredients_pantry_reference", unique: true, definitionIncludes: ["household_id", "pantry_reference_id", "WHERE (pantry_reference_id IS NOT NULL)"] },
    { table: "planning_recipes", name: "idx_planning_recipes_archive_title", unique: false, definitionIncludes: ["household_id", "archived", "lower(title)"] },
    { table: "planning_recipe_ingredients", name: "idx_planning_recipe_ingredients_ingredient", unique: false, definitionIncludes: ["household_id", "ingredient_id"] },
    { table: "planning_recipe_ingredients", name: "planning_recipe_ingredients_order_unique", unique: true, definitionIncludes: ["(household_id, recipe_id, sort_order)"] }
  ]
});
