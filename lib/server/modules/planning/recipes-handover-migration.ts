import type { ModuleMigration, DatabaseExecutor } from "@/lib/server/db";
import { canonicalMigrationPayload } from "@/lib/server/module-migration";
import { verifyOwnedSchema } from "@/lib/server/owned-schema";
import { LEGACY_RECIPE_TABLES, RECIPES_TABLE_PAIRS, RETAINED_PLANNING_TABLES } from "../recipes/ownership";
import contract from "./schema-v7-contract.json";

const statements = [
  "ALTER TABLE shopping_list_items DROP CONSTRAINT shopping_items_ingredient_fkey",
  "DROP TABLE planning_starter_recipe_imports, planning_starter_ingredient_links, planning_meal_ingredients, planning_meals, planning_recipe_ingredients, planning_recipes, planning_ingredients"
];

export async function verifyCompleteRecipeCopy(database: DatabaseExecutor) {
  for (const [source, target] of RECIPES_TABLE_PAIRS) {
    const difference = await database.query(`SELECT EXISTS(
      (SELECT * FROM ${source} EXCEPT ALL SELECT * FROM ${target})
      UNION ALL (SELECT * FROM ${target} EXCEPT ALL SELECT * FROM ${source})) AS changed`);
    if (difference.rows[0].changed) throw new Error(`Incomplete recipe handover: ${source} differs from ${target}.`);
  }
}

// Staged owning end migration: the offline operator applies it atomically with
// Recipes v1/copy. The runtime remains at Planning v6 until the coordinated release.
export const PLANNING_RECIPES_HANDOVER_MIGRATION: ModuleMigration = {
  version: 7, name: "handover-recipe-ownership",
  checksum: "2b4533fa4ae4c90af83b4bf13ea5410742ffdf7fa9b0f18bea4925f6cb5ebe31",
  payload: canonicalMigrationPayload({ format: "monura/planning-recipes-handover/v1",
    guard: "all-seven-source-tables-empty-or-exact-complete-target-copy; no-cascade; atomic-with-owner-ledgers", statements }),
  async up(database) {
    // The declared empty-or-exact-copy guard requires an unfiltered view even
    // when this owning migration is invoked outside the operator wrapper.
    await database.query("SET LOCAL row_security = off");
    // Fresh Planning/reinstallation may discard only empty historical tables.
    // Populated sources require a complete, exact copy before anything is dropped.
    let populated = false;
    for (const source of LEGACY_RECIPE_TABLES) {
      if ((await database.query(`SELECT 1 FROM ${source} LIMIT 1`)).rows.length) populated = true;
    }
    if (populated) await verifyCompleteRecipeCopy(database);
    for (const sql of statements) await database.query(sql);
  },
  async verify(database, options) {
    if (!options.schemaValidation) return;
    await verifyOwnedSchema(database, RETAINED_PLANNING_TABLES, contract, "planning@7");
    if ((await database.query("SELECT 1 FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[])", [LEGACY_RECIPE_TABLES])).rows.length) {
      throw new Error("Schema drift detected for planning@7: legacy recipe tables remain.");
    }
  }
};
