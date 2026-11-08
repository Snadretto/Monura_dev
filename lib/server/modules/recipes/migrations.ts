import type { ModuleMigration } from "@/lib/server/db";

// #89 will append the real Recipes schema and its verified ownership handover.
// These empty inventories must never be interpreted as an operational module.
export const RECIPES_MIGRATIONS: readonly ModuleMigration[] = [];
export const RECIPES_OWNED_TABLES: readonly string[] = [];
