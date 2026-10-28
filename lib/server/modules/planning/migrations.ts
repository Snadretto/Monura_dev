import { defineSqlMigration } from "@/lib/server/module-migration";
import { PLANNING_HOUSEHOLD_MIGRATION } from "@/lib/server/modules/planning/household-migration";
import { PLANNING_RECIPE_MIGRATION } from "@/lib/server/modules/planning/recipe-migration";
import { PLANNING_MEAL_MIGRATION } from "@/lib/server/modules/planning/meal-migration";
import { PLANNING_PROCUREMENT_MIGRATION } from "@/lib/server/modules/planning/procurement-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import { PLANNING_SCHEMA_V1 } from "@/lib/server/modules/planning/schema-contracts";
import { PLANNING_STARTER_MIGRATION } from "./starter-migration";

export const PLANNING_OWNED_TABLES = [
  "planning_starter_recipe_imports",
  "planning_starter_ingredient_links",
  "shopping_list_items",
  "planning_procurement_previews",
  "planning_procurement_runs",
  "planning_meal_ingredients",
  "planning_meals",
  "planning_recipe_ingredients",
  "planning_recipes",
  "planning_ingredients",
  "shopping_lists"
] as const;

export const PLANNING_MIGRATIONS = [
  withSchemaVerification(
    defineSqlMigration({
      version: 1,
      name: "create-planning-schema",
      checksum: "df2298c421499d3b6471bddd07ddde2d6faad59e507d1abb0e3ab264fbcc19ce",
      statements: [
        `
        CREATE TABLE IF NOT EXISTS shopping_lists (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
        `
        CREATE TABLE IF NOT EXISTS shopping_list_items (
          id SERIAL PRIMARY KEY,
          shopping_list_id INTEGER NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          amount TEXT NOT NULL DEFAULT '',
          unit TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          is_checked BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id
        ON shopping_list_items(shopping_list_id)
        `
      ]
    }),
    "planning@1",
    PLANNING_SCHEMA_V1
  ),
  PLANNING_HOUSEHOLD_MIGRATION,
  PLANNING_RECIPE_MIGRATION,
  PLANNING_MEAL_MIGRATION,
  PLANNING_PROCUREMENT_MIGRATION,
  PLANNING_STARTER_MIGRATION
] as const;
