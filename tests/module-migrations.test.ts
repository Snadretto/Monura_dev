import { memoryMigrationPool } from "./helpers/memory-migration-pool";
import type { HouseholdContext } from "@/lib/server/households/context";
import { afterEach, describe, expect, it } from "vitest";

import { MODULE_IDS, isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import { CORE_OWNED_TABLES } from "@/lib/server/core/migrations";
import {
  ensureCoreDatabase,
  ensureDatabase,
  type DatabasePool,
  resetModuleDatabaseReadinessForTesting,
  setDatabasePoolForTesting
} from "@/lib/server/db";
import { HouseholdContextError, ModuleUnavailableError } from "@/lib/server/errors";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { getEffectiveModuleManifest } from "@/lib/server/module-config";
import { fetchBudgetCategories } from "@/lib/server/modules/budget/service";
import { BUDGET_MIGRATIONS } from "@/lib/server/modules/budget/migrations";
import { fetchItems } from "@/lib/server/modules/pantry/service";
import { PLANNING_MIGRATIONS } from "@/lib/server/modules/planning/migrations";
import {
  fetchShoppingLists
} from "@/lib/server/modules/planning/service";

const fixtureHousehold = "00000000-0000-4000-8000-000000000059";
async function fixtureList(database: DatabasePool, name: string, notes = "") {
  return (await database.query<{ id: number; name: string; notes: string }>(
    "INSERT INTO shopping_lists (household_id, name, notes, created_at, updated_at) VALUES ($1, $2, $3, 'synthetic-time', 'synthetic-time') RETURNING id, name, notes",
    [fixtureHousehold, name, notes])).rows[0];
}
async function fixtureLists(database: DatabasePool) { return (await database.query("SELECT id, name, notes FROM shopping_lists")).rows; }

const originalEnabledModules = process.env.MONURA_ENABLED_MODULES;

const OWNED_TABLES: Record<ModuleId, readonly string[]> = {
  recipes: [],
  pantry: ["items", "pantry_standard_items", "zones"],
  planning: ["planning_starter_recipe_imports", "planning_starter_ingredient_links", "shopping_list_items", "planning_procurement_previews", "planning_procurement_runs", "planning_meal_ingredients", "planning_meals", "planning_recipe_ingredients", "planning_recipes", "planning_ingredients", "shopping_lists"],
  budget: [
    "budget_accounts",
    "budget_categories",
    "budget_category_plans",
    "budget_creditor_payments",
    "budget_creditors",
    "budget_goal_contributions",
    "budget_goals",
    "budget_items",
    "budget_periods",
    "budget_receipt_line_items",
    "budget_receipts",
    "budget_settings",
    "budget_transactions"
  ],
  vehicles: ["vehicle_documents", "vehicle_energy_entries", "vehicle_event_documents", "vehicle_event_items", "vehicle_events", "vehicle_leases", "vehicle_mileage_entries", "vehicle_ocr_draft_items", "vehicle_ocr_drafts", "vehicle_service_schedules", "vehicle_technical_attributes", "vehicle_technical_profiles", "vehicle_tire_mounts", "vehicle_tire_sets", "vehicle_vignettes", "vehicles"]
};

const MIGRATION_HEADS: Record<ModuleId, number> = {
  recipes: 0,
  pantry: 4,
  planning: 6,
  budget: 5,
  vehicles: 11
};

let pool: (DatabasePool & { end?: () => Promise<void> }) | null = null;

function createMemoryPool(): DatabasePool & { end?: () => Promise<void> } {
  return memoryMigrationPool();
}

async function useFreshDatabase(enabledModuleIds: readonly ModuleId[]) {
  process.env.MONURA_ENABLED_MODULES = enabledModuleIds.join(",");
  pool = createMemoryPool();
  setDatabasePoolForTesting(pool);
  await ensureDatabase();
  await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Synthetic fixture')", [fixtureHousehold]);
  return pool;
}

async function publicTableNames(database: DatabasePool): Promise<string[]> {
  const result = await database.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
     ORDER BY table_name ASC`
  );
  return result.rows.map((row) => String(row.table_name));
}

afterEach(async () => {
  if (pool?.end) await pool.end();
  pool = null;
  setDatabasePoolForTesting(null);

  if (originalEnabledModules === undefined) {
    delete process.env.MONURA_ENABLED_MODULES;
  } else {
    process.env.MONURA_ENABLED_MODULES = originalEnabledModules;
  }
});

describe("module-owned migrations", () => {
  const moduleCombinations = Array.from(
    { length: 2 ** MODULE_IDS.length - 1 },
    (_, maskIndex) => MODULE_IDS.filter((_, index) => ((maskIndex + 1) & (1 << index)) !== 0)
  );

  it.each(moduleCombinations.map((enabled) => [enabled.join(","), enabled] as const))(
    "creates only core plus the %s schema",
    async (_label, enabledModuleIds) => {
    const database = await useFreshDatabase(enabledModuleIds);
    const expectedTables = [
      ...CORE_OWNED_TABLES,
      ...enabledModuleIds.flatMap((moduleId) => OWNED_TABLES[moduleId])
    ].sort();

    expect(await publicTableNames(database)).toEqual(expectedTables);

    const applied = await database.query<{ module_id: string; total: number }>(
      `SELECT module_id, COUNT(*)::int AS total
       FROM monura_module_migrations
       GROUP BY module_id
       ORDER BY module_id ASC`
    );
    expect(applied.rows).toEqual(
      [...enabledModuleIds]
        .filter(isModuleRuntimeReady)
        .sort()
        .map((moduleId) => ({ module_id: moduleId, total: MIGRATION_HEADS[moduleId] }))
    );
    }
  );

  it("is idempotent and preserves disabled module data through reactivation", async () => {
    const database = await useFreshDatabase(["planning"]);
    const created = await fixtureList(database, "Preserved list", "Keep me");

    process.env.MONURA_ENABLED_MODULES = "budget";
    await ensureDatabase();
    expect(await publicTableNames(database)).toContain("shopping_lists");
    await expect(fetchShoppingLists(undefined as unknown as HouseholdContext)).rejects.toBeInstanceOf(HouseholdContextError);

    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    await ensureDatabase();
    await ensureDatabase();

    expect(await fixtureLists(database)).toEqual([
      expect.objectContaining({ id: created.id, name: "Preserved list", notes: "Keep me" })
    ]);
    const ledgerCount = await database.query<{ total: number }>(
      "SELECT COUNT(*)::int AS total FROM monura_module_migrations"
    );
    expect(ledgerCount.rows[0]?.total).toBe(
      MIGRATION_HEADS.planning + MIGRATION_HEADS.budget
    );
  });

  it("rejects direct disabled-service access before creating its schema", async () => {
    const database = await useFreshDatabase(["planning"]);

    await expect(fetchItems(undefined as unknown as HouseholdContext)).rejects.toBeInstanceOf(HouseholdContextError);
    await expect(fetchBudgetCategories(undefined as unknown as HouseholdContext)).rejects.toBeInstanceOf(HouseholdContextError);
    expect(await publicTableNames(database)).toEqual([
      ...CORE_OWNED_TABLES,
      ...OWNED_TABLES.planning
    ].sort());
  });

  it("adds Pantry after Planning without changing Planning data and activates the extension", async () => {
    const database = await useFreshDatabase(["planning"]);
    const created = await fixtureList(database, "Planning came first");

    process.env.MONURA_ENABLED_MODULES = "planning,pantry";
    await ensureDatabase();

    expect(await fixtureLists(database)).toEqual([
      expect.objectContaining({ id: created.id, name: "Planning came first" })
    ]);
    expect(await publicTableNames(database)).toContain("items");
    expect(await publicTableNames(database)).not.toContain("budget_settings");
    expect(getEffectiveModuleManifest().extensions.map((extension) => extension.id)).toEqual([
      "pantry-planning"
    ]);
  });

  it("fails safely when an applied migration checksum no longer matches", async () => {
    const database = await useFreshDatabase(["planning"]);
    await database.query(
      "UPDATE monura_module_migrations SET checksum = $1 WHERE module_id = 'planning' AND version = 1",
      ["0".repeat(64)]
    );

    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase()).rejects.toThrow("immutable application migration");
  });

  it("rejects a migration whose canonical payload changed without a checksum update", async () => {
    await useFreshDatabase(["planning"]);
    const migration = PLANNING_MIGRATIONS[0];
    const originalPayload = migration.payload;

    try {
      migration.payload = `${originalPayload}\nchanged`;
      resetModuleDatabaseReadinessForTesting("planning");
      await expect(ensureDatabase()).rejects.toThrow(
        "checksum does not match its canonical payload"
      );
    } finally {
      migration.payload = originalPayload;
    }
  });

  it("refuses a database with a newer module migration version", async () => {
    const database = await useFreshDatabase(["planning"]);
    await database.query(
      `INSERT INTO monura_module_migrations
         (module_id, version, name, checksum, duration_ms)
       VALUES ('planning', $1, 'future-version', $2, 0)`,
      [MIGRATION_HEADS.planning + 1, "f".repeat(64)]
    );

    resetModuleDatabaseReadinessForTesting("planning");
    await expect(ensureDatabase()).rejects.toThrow(`unknown version ${MIGRATION_HEADS.planning + 1}`);
  });

  it("adopts legacy Budget seed markers without deleting user data", async () => {
    process.env.MONURA_ENABLED_MODULES = "budget";
    pool = createMemoryPool();
    setDatabasePoolForTesting(pool);
    await ensureCoreDatabase();
    for (const migration of BUDGET_MIGRATIONS.slice(0, 3)) {
      await migration.up(pool);
      await pool.query(
        `INSERT INTO monura_module_migrations
           (module_id, version, name, checksum, duration_ms)
         VALUES ('budget', $1, $2, $3, 0)`,
        [migration.version, migration.name, migration.checksum]
      );
    }
    const database = pool;
    const now = "2026-07-15T12:00:00Z";
    await database.query(
      `INSERT INTO budget_categories
         (name, parent_id, kind, budget_amount_rappen, budget_frequency,
          monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
       VALUES ('User category', NULL, 'expense', 0, 'monthly', 0, 0, TRUE, 0, $1, $1)`,
      [now]
    );
    await database.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('seed_version', '1', $1, $1)`,
      [now]
    );

    await database.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Confirmed legacy')", [fixtureHousehold]);
    await database.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [fixtureHousehold]);
    await ensureDatabase();
    expect((await database.query("SELECT name FROM budget_categories")).rows).toEqual([
      expect.objectContaining({ name: "User category" })
    ]);
    const marker = await database.query<{ value: string }>(
      "SELECT value FROM budget_settings WHERE key = 'budget_reset_version'"
    );
    expect(marker.rows[0]?.value).toBe("1");
  });

  it("requires an exact disabled-module plan and purges no other module", async () => {
    const database = await useFreshDatabase(["planning", "budget"]);
    await fixtureList(database, "Remove only after confirmation");

    await expect(planModuleDataPurge("planning")).rejects.toThrow("must be disabled");

    process.env.MONURA_ENABLED_MODULES = "budget";
    const plan = await planModuleDataPurge("planning");
    expect(plan.tables).toEqual([
      { name: "planning_starter_recipe_imports", exists: true, rowCount: 0 },
      { name: "planning_starter_ingredient_links", exists: true, rowCount: 0 },
      { name: "shopping_list_items", exists: true, rowCount: 0 },
      { name: "planning_procurement_previews", exists: true, rowCount: 0 },
      { name: "planning_procurement_runs", exists: true, rowCount: 0 },
      { name: "planning_meal_ingredients", exists: true, rowCount: 0 },
      { name: "planning_meals", exists: true, rowCount: 0 },
      { name: "planning_recipe_ingredients", exists: true, rowCount: 0 },
      { name: "planning_recipes", exists: true, rowCount: 0 },
      { name: "planning_ingredients", exists: true, rowCount: 0 },
      { name: "shopping_lists", exists: true, rowCount: 1 }
    ]);
    expect(plan.appliedMigrationVersions).toEqual([1, 2, 3, 4, 5, 6]);

    await expect(purgeModuleData("planning", "0".repeat(64))).rejects.toThrow(
      "changed after the purge plan"
    );
    await purgeModuleData("planning", plan.planHash);

    const remainingTables = await publicTableNames(database);
    expect(remainingTables).not.toContain("shopping_lists");
    expect(remainingTables).not.toContain("shopping_list_items");
    expect(remainingTables).toContain("budget_transactions");
    for (const table of CORE_OWNED_TABLES) expect(remainingTables).toContain(table);
    const remainingLedger = await database.query<{ module_id: string }>(
      "SELECT DISTINCT module_id FROM monura_module_migrations ORDER BY module_id"
    );
    expect(remainingLedger.rows).toEqual([{ module_id: "budget" }]);
  });
});
