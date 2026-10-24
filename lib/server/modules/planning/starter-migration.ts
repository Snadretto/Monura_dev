import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { verifyHouseholdTables } from "@/lib/server/households/migration-v1";
import { householdPolicyStatements } from "@/lib/server/households/policy-sql";
import { PLANNING_PROCUREMENT_MIGRATION } from "./procurement-migration";

const tables = ["planning_starter_recipe_imports", "planning_starter_ingredient_links"];
const references = tables.map((table, index) => ({ table, columns: ["household_id", index ? "ingredient_id" : "recipe_id"],
  parent: index ? "planning_ingredients" : "planning_recipes", parentColumns: ["household_id", "id"], deleteRule: "c" }));
const statements = [
  `CREATE TABLE planning_starter_recipe_imports (
    household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    template_id TEXT NOT NULL, template_version INTEGER NOT NULL CHECK (template_version > 0),
    recipe_id UUID NOT NULL, PRIMARY KEY (household_id, template_id),
    FOREIGN KEY (household_id, recipe_id) REFERENCES planning_recipes(household_id,id) ON DELETE CASCADE
  )`,
  `CREATE TABLE planning_starter_ingredient_links (
    household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    template_id TEXT NOT NULL, ingredient_id UUID NOT NULL, PRIMARY KEY (household_id, template_id),
    FOREIGN KEY (household_id, ingredient_id) REFERENCES planning_ingredients(household_id,id) ON DELETE CASCADE
  )`,
  ...tables.flatMap(table => householdPolicyStatements("planning", table))
];

export const PLANNING_STARTER_MIGRATION = withSchemaVerification({
  ...defineSqlMigration({ version: 6, name: "add-swiss-starter-import-identities", checksum: "41529af50f6c582e958f9876d8a468c3c343d0b731bdc6cd128bbf5046e30108", statements }),
  async verify(database, options) {
    await PLANNING_PROCUREMENT_MIGRATION.verify?.(database, options);
    if (!options.schemaValidation) return;
    await verifyHouseholdTables(database, "planning", tables, references);
    const checks = (await database.query<{ valid: boolean; definition: string }>(`SELECT convalidated AS valid,
      pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='planning_starter_recipe_imports'::regclass AND contype='c'`)).rows;
    if (checks.length !== 1 || !checks[0].valid || checks[0].definition !== "CHECK ((template_version > 0))") {
      throw new Error("Schema drift detected for planning@6: invalid template version constraint.");
    }
  }
}, "planning@6", { tables: [
  defineSchemaTable(tables[0], { household_id: "uuid", template_id: "text", template_version: "integer", recipe_id: "uuid" }, { primaryKey: ["household_id", "template_id"] }),
  defineSchemaTable(tables[1], { household_id: "uuid", template_id: "text", ingredient_id: "uuid" }, { primaryKey: ["household_id", "template_id"] })
] });
