import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabase, resetModuleDatabaseReadinessForTesting, type DatabasePool } from "@/lib/server/db";
import { planModuleDataPurge, purgeModuleData } from "@/lib/server/module-data";
import { BUDGET_MIGRATIONS, BUDGET_OWNED_TABLES } from "@/lib/server/modules/budget/migrations";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describeWithPostgres("Budget v5 legacy conversion and lifecycle on PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["budget", "pantry", "planning"]); });
  beforeEach(async () => { await f.reset(); });
  afterAll(async () => { await f?.close(); });
  async function legacy() {
    await f.pool.query(`DROP TABLE ${BUDGET_OWNED_TABLES.join(", ")}`);
    await f.pool.query("DELETE FROM monura_module_migrations WHERE module_id = 'budget'");
    for (const m of BUDGET_MIGRATIONS.slice(0, 4)) {
      await m.up(f.pool as unknown as DatabasePool);
      await f.pool.query("INSERT INTO monura_module_migrations (module_id, version, name, checksum, duration_ms) VALUES ('budget', $1, $2, $3, 0)", [m.version, m.name, m.checksum]);
    }
    resetModuleDatabaseReadinessForTesting("budget");
  }
  async function snapshot() {
    const result: Record<string, unknown[]> = {};
    for (const table of BUDGET_OWNED_TABLES) result[table] = (await f.pool.query(`SELECT * FROM ${table} ORDER BY ${table === "budget_settings" ? "key" : "id"}`)).rows;
    return result;
  }
  async function seedLegacy() {
    await f.pool.query(`
      INSERT INTO budget_settings VALUES ('custom_setting', 'keep', 'before', 'before');
      INSERT INTO budget_categories (id, name, kind, created_at, updated_at) VALUES (10, 'Legacy parent', 'expense', 'before', 'before');
      INSERT INTO budget_categories (id, name, parent_id, kind, created_at, updated_at) VALUES (11, 'Legacy child', 10, 'expense', 'before', 'before');
      INSERT INTO budget_category_plans (category_id, scenario, budget_amount_rappen, created_at, updated_at) VALUES (11, 'target', 12345, 'before', 'before');
      INSERT INTO budget_periods (month_key, start_date, created_at, updated_at) VALUES ('2026-07', '2026-06-27', 'before', 'before');
      INSERT INTO budget_accounts (id, name, initial_rappen, created_at, updated_at) VALUES (10, 'Legacy reserve', 54321, 'before', 'before');
      INSERT INTO budget_items (id, name, category_id, account_id, account_entry_type, amount_rappen, frequency, start_date, created_at, updated_at) VALUES (10, 'Legacy rule', 11, 10, 'credit', 123, 'monthly', '2026-07-01', 'before', 'before');
      INSERT INTO budget_receipts (id, merchant, status, transaction_id, created_at, updated_at) VALUES (10, 'Legacy receipt', 'confirmed', 10, 'before', 'before');
      INSERT INTO budget_transactions (id, occurred_on, amount_rappen, category_id, account_id, budget_item_id, receipt_id, source, occurrence_key, created_at, updated_at) VALUES (10, '2026-07-10', 123, 11, 10, 10, 10, 'recurring', 'legacy-occurrence', 'before', 'before');
      INSERT INTO budget_goals (id, name, target_rappen, created_at, updated_at) VALUES (10, 'Legacy goal', 98765, 'before', 'before');
      INSERT INTO budget_goal_contributions (goal_id, transaction_id, amount_rappen, contributed_on, created_at) VALUES (10, 10, 123, '2026-07-10', 'before');
      INSERT INTO budget_creditors (id, name, original_rappen, open_rappen, created_at, updated_at) VALUES (10, 'Legacy debt', 9999, 9876, 'before', 'before');
      INSERT INTO budget_creditor_payments (creditor_id, transaction_id, amount_rappen, paid_on, created_at) VALUES (10, 10, 123, '2026-07-10', 'before');
      INSERT INTO budget_receipt_line_items (receipt_id, raw_text, suggested_category_id, confirmed_category_id) VALUES (10, 'Legacy line', 11, 11);
    `);
  }

  it("installs fresh without inferring an anchor or seeding a household", async () => {
    expect((await f.pool.query("SELECT * FROM monura_legacy_household")).rows).toEqual([]);
    for (const rows of Object.values(await snapshot())) expect(rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id = 'budget' ORDER BY version")).rows.map(r => r.version)).toEqual([1, 2, 3, 4, 5]);
    resetModuleDatabaseReadinessForTesting("budget");
    await ensureDatabase(["budget"]);
  });

  it("rolls back an unanchored upgrade and preserves all legacy rows and links after confirmation", async () => {
    await legacy(); await seedLegacy(); const before = await snapshot();
    await expect(ensureDatabase(["budget"])).rejects.toThrow(/monura_legacy_household/i);
    expect(await snapshot()).toEqual(before);
    expect((await f.pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'budget_accounts' AND column_name = 'household_id'")).rows).toEqual([]);
    expect((await f.pool.query("SELECT version FROM monura_module_migrations WHERE module_id = 'budget' AND version = 5")).rows).toEqual([]);
    await f.pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [f.a]);
    resetModuleDatabaseReadinessForTesting("budget");
    await ensureDatabase(["budget"]); await f.grant();
    const after = await snapshot();
    for (const table of BUDGET_OWNED_TABLES) {
      expect(after[table], table).toEqual(before[table].map(row => ({ ...(row as object), household_id: f.a })));
    }
    resetModuleDatabaseReadinessForTesting("budget");
    await ensureDatabase(["budget"]);
    expect(await snapshot()).toEqual(after);
  });

  it.each(["custom_setting", "budget_rules_version"])("requires explicit ownership for settings-only data: %s", async key => {
    await legacy();
    await f.pool.query("INSERT INTO budget_settings (key, value, created_at, updated_at) VALUES ($1, 'custom-value', 'before', 'before') ON CONFLICT (key) DO UPDATE SET value = 'custom-value'", [key]);
    const before = await snapshot();
    await expect(ensureDatabase(["budget"])).rejects.toThrow(/monura_legacy_household/i);
    expect(await snapshot()).toEqual(before);
  });

  it("detects current household schema drift on restart", async () => {
    await f.pool.query("ALTER TABLE budget_receipts NO FORCE ROW LEVEL SECURITY");
    resetModuleDatabaseReadinessForTesting("budget");
    await expect(ensureDatabase(["budget"])).rejects.toThrow(/unsafe household policy/i);
  });

  it("purges the cyclic owner tables together, protects outside dependencies and reinstalls empty", async () => {
    process.env.MONURA_ENABLED_MODULES = "pantry,planning";
    await f.pool.query("CREATE TABLE outside_reference (category_id INTEGER REFERENCES budget_categories(id))");
    const blocked = await planModuleDataPurge("budget");
    await expect(purgeModuleData("budget", blocked.planHash)).rejects.toMatchObject({ code: "2BP01" });
    expect((await f.pool.query("SELECT COUNT(*)::int AS total FROM monura_module_migrations WHERE module_id = 'budget'")).rows[0].total).toBe(5);
    await f.pool.query("DROP TABLE outside_reference");
    const plan = await planModuleDataPurge("budget");
    await purgeModuleData("budget", plan.planHash);
    expect((await f.pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE 'budget_%'")).rows).toEqual([]);
    expect((await f.pool.query("SELECT COUNT(*)::int AS total FROM monura_households")).rows[0].total).toBe(3);
    await f.pool.query("SELECT * FROM items"); await f.pool.query("SELECT * FROM shopping_lists");
    process.env.MONURA_ENABLED_MODULES = "budget,pantry,planning";
    await ensureDatabase(["budget"]);
    for (const rows of Object.values(await snapshot())) expect(rows).toEqual([]);
  });
});
