import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as budget from "@/lib/server/modules/budget/service";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";
import { BUDGET_OWNED_TABLES } from "@/lib/server/modules/budget/migrations";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import * as categoriesRoute from "@/app/api/budget/categories/route";
import * as categoryRoute from "@/app/api/budget/categories/[id]/route";
import { GET as exportRoute } from "@/app/api/budget/export/route";
import { POST as confirmRoute } from "@/app/api/budget/receipts/[id]/confirm/route";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
const date = "2026-07-10", month = "2026-07";
const categoryPayload = { name: "Supermarket", kind: "expense", parent_id: null, monthly_budget: 100, target_monthly_budget: 200 };
const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;

describeWithPostgres("Budget household isolation on PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["budget"]); });
  beforeEach(async () => { for (const id of sessions.splice(0)) removeSession(id); await f.reset(); });
  afterAll(async () => { for (const id of sessions) removeSession(id); await f?.close(); });
  const run = <T>(h: string, work: (context: HouseholdContext) => Promise<T>) => f.run(h, "budget", work);
  const seed = (h: string, marker = "Same name") => run(h, async c => {
    const category = await budget.createBudgetCategory(c, categoryPayload);
    const account = await budget.createBudgetAccount(c, { name: marker, initial_amount: 100 });
    const item = await budget.createBudgetItem(c, { name: marker, category_id: category.id, amount: 5, frequency: "monthly", due_day: 10, due_month: null, start_date: "2026-07-01" });
    const transaction = await budget.createBudgetTransaction(c, { date, amount: 10, category_id: category.id, account_id: account.id, account_entry_type: "debit", merchant: marker });
    const goal = await budget.createBudgetGoal(c, { name: marker, target_amount: 100 });
    await budget.contributeToBudgetGoal(c, goal.id, { amount: 5, date });
    const creditor = await budget.createBudgetCreditor(c, { name: marker, original_amount: 100, open_amount: 100, monthly_payment: 10 });
    await budget.recordBudgetCreditorPayment(c, creditor.id, { amount: 10, date, category_id: category.id });
    const receipt = await budget.createBudgetReceiptDraft(c, { raw_text: `${marker}\nMilch 5.00\nTotal 5.00` });
    await budget.confirmBudgetReceipt(c, receipt.id, { date, amount: 5, category_id: category.id });
    await budget.updateBudgetOverviewStartMonth(c, { start_month: 7 });
    await budget.updateBudgetPeriod(c, month, { start_date: "2026-06-25" });
    return { category, account, item, transaction, goal, creditor, receipt };
  });
  async function login(subject: string, household?: string) {
    const id = await createSession({ access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600,
      refresh_expires_in: 7200 }, { username: subject, displayName: subject, email: "fixture@example.invalid" },
    { issuer: f.issuer, subject }, "synthetic-nonce");
    sessions.push(id);
    if (household) await selectSessionHousehold(id, household, (await getActiveSession(id)).session!.revision);
    return id;
  }
  async function request(id: string, path: string, method = "GET", payload?: unknown, overrides: Record<string, string> = {}) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(`${origin}${path}`, { method, headers: { cookie: `monura_session=${id}`, origin,
      "content-type": "application/json", "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken, ...overrides },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  }
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

  it("isolates every table, scenario, period, balance and correction", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await run(f.a, async c => {
      for (const table of BUDGET_OWNED_TABLES) {
        const rows = (await queryHouseholdDatabase(c, "budget", `SELECT household_id FROM ${table}`)).rows;
        expect(rows.length, table).toBeGreaterThan(0);
        expect(rows.every(row => row.household_id === f.a), table).toBe(true);
      }
      await budget.updateBudgetPeriod(c, month, { start_date: "2026-06-28" });
      await budget.updateBudgetOverviewStartMonth(c, { start_month: 8 });
      await budget.updateBudgetTransaction(c, a.transaction.id, { amount: 20 });
      expect((await budget.fetchBudgetAccounts(c))[0].currentRappen).toBe(8000);
      await budget.deleteBudgetTransaction(c, a.transaction.id);
      expect((await budget.fetchBudgetAccounts(c))[0].currentRappen).toBe(10000);
      expect((await budget.getBudgetDashboard(c, month, "current")).categories[0].budgetRappen).toBe(10000);
      expect((await budget.getBudgetDashboard(c, month, "target")).categories[0].budgetRappen).toBe(20000);
      expect((await budget.getBudgetYearOverview(c, "2026")).months).toHaveLength(5);
    });
    await run(f.b, async c => {
      expect((await budget.fetchBudgetAccounts(c))[0]).toMatchObject({ id: b.account.id, currentRappen: 9000 });
      expect(await budget.getBudgetOverviewStartMonth(c)).toBe(7);
      expect((await budget.getBudgetPeriod(c, month)).startDate).not.toBe("2026-06-28");
      expect((await budget.fetchBudgetGoals(c))[0].currentRappen).toBe(500);
      expect((await budget.fetchBudgetCreditors(c))[0].openRappen).toBe(9000);
      expect(await budget.getBudgetReceipt(c, b.receipt.id)).toMatchObject({ status: "confirmed" });
    });
  });

  it("treats foreign IDs as absent across simple and compound operations", async () => {
    await seed(f.a); const b = await seed(f.b);
    await run(f.a, async c => {
      expect(await budget.updateBudgetCategory(c, b.category.id, { name: "Foreign" })).toBeNull();
      expect(await budget.deleteBudgetCategory(c, b.category.id)).toBe(false);
      expect(await budget.updateBudgetAccount(c, b.account.id, { name: "Foreign" })).toBeNull();
      expect(await budget.deleteBudgetAccount(c, b.account.id)).toBe(false);
      expect(await budget.updateBudgetItem(c, b.item.id, { name: "Foreign" })).toBeNull();
      expect(await budget.deleteBudgetItem(c, b.item.id)).toBe(false);
      expect(await budget.updateBudgetTransaction(c, b.transaction.id, { amount: 1 })).toBeNull();
      expect(await budget.deleteBudgetTransaction(c, b.transaction.id)).toBe(false);
      expect(await budget.updateBudgetGoal(c, b.goal.id, { name: "Foreign" })).toBeNull();
      expect(await budget.contributeToBudgetGoal(c, b.goal.id, { amount: 1, date })).toBeNull();
      expect(await budget.updateBudgetCreditor(c, b.creditor.id, { name: "Foreign" })).toBeNull();
      expect(await budget.recordBudgetCreditorPayment(c, b.creditor.id, { amount: 1, date, category_id: b.category.id })).toBeNull();
      expect(await budget.getBudgetReceipt(c, b.receipt.id)).toBeNull();
      expect(await budget.confirmBudgetReceipt(c, b.receipt.id, { amount: 1, date, category_id: b.category.id })).toBeNull();
    });
    expect(await run(f.b, c => budget.fetchBudgetAccounts(c))).toEqual([expect.objectContaining({ id: b.account.id, name: "Same name", currentRappen: 9000 })]);
  });

  it("rejects foreign associations and rolls compound failures back", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    const before = await run(f.a, c => budget.buildBudgetExport(c));
    const attempts: Array<(c: HouseholdContext) => Promise<unknown>> = [
      (c: HouseholdContext) => budget.createBudgetCategory(c, { ...categoryPayload, parent_id: b.category.id }),
      (c: HouseholdContext) => budget.updateBudgetCategory(c, a.category.id, { parent_id: b.category.id }),
      (c: HouseholdContext) => budget.createBudgetItem(c, { name: "Foreign", amount: 1, category_id: b.category.id, frequency: "monthly", due_day: 10, due_month: null, start_date: date }),
      (c: HouseholdContext) => budget.updateBudgetItem(c, a.item.id, { account_id: b.account.id, account_entry_type: "debit" }),
      (c: HouseholdContext) => budget.createBudgetTransaction(c, { date, amount: 1, category_id: a.category.id, account_id: b.account.id, account_entry_type: "debit" }),
      (c: HouseholdContext) => budget.updateBudgetTransaction(c, a.transaction.id, { category_id: b.category.id }),
      (c: HouseholdContext) => budget.recordBudgetCreditorPayment(c, a.creditor.id, { amount: 1, date, category_id: b.category.id }),
      (c: HouseholdContext) => budget.createBudgetCategory(c, { ...categoryPayload, household_id: f.b })
    ];
    for (const attempt of attempts) await expect(run(f.a, attempt)).rejects.toThrow();
    const after = await run(f.a, c => budget.buildBudgetExport(c));
    expect({ ...after, exportedAt: null }).toEqual({ ...before, exportedAt: null });
  });

  it("enforces household writes and every composite reference even for maintenance", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await expect(run(f.a, c => queryHouseholdDatabase(c, "budget", "UPDATE budget_accounts SET household_id = $1 WHERE id = $2", [f.b, a.account.id]))).rejects.toMatchObject({ code: "42501" });
    const references = (await f.pool.query<{ child: string; parent: string; column_name: string }>(`SELECT child.relname AS child, parent.relname AS parent, a.attname AS column_name
      FROM pg_constraint k JOIN pg_class child ON child.oid = k.conrelid JOIN pg_class parent ON parent.oid = k.confrelid
      JOIN pg_namespace n ON n.oid = child.relnamespace JOIN pg_attribute a ON a.attrelid = child.oid AND a.attnum = k.conkey[2]
      WHERE n.nspname = current_schema() AND k.contype = 'f' AND array_length(k.conkey, 1) = 2 AND child.relname LIKE 'budget_%'`)).rows;
    expect(references.length).toBeGreaterThan(12);
    for (const ref of references) {
      const foreign = (await f.pool.query(`SELECT id FROM ${ref.parent} WHERE household_id = $1 LIMIT 1`, [f.b])).rows[0].id;
      await expect(f.pool.query(`UPDATE ${ref.child} SET ${ref.column_name} = $1 WHERE household_id = $2`, [foreign, f.a]), `${ref.child}.${ref.column_name}`).rejects.toMatchObject({ code: "23503" });
    }
    await expect(run(f.a, c => queryHouseholdDatabase(c, "budget", "UPDATE budget_transactions SET category_id = $1 WHERE id = $2", [b.category.id, a.transaction.id]))).rejects.toMatchObject({ code: "23503" });
  });

  it("serializes parallel dashboards and annual generation without duplicates", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await Promise.all([
      ...Array.from({ length: 6 }, () => run(f.a, c => budget.getBudgetDashboard(c, month))),
      run(f.a, c => budget.getBudgetYearOverview(c, "2026", "target")),
      run(f.b, c => budget.getBudgetYearOverview(c, "2026"))
    ]);
    expect((await f.pool.query(`SELECT household_id, occurrence_key, COUNT(*) FROM budget_transactions
      WHERE occurrence_key IS NOT NULL GROUP BY household_id, occurrence_key HAVING COUNT(*) > 1`)).rows).toEqual([]);
    for (const [h, item] of [[f.a, a.item], [f.b, b.item]] as const) {
      const rows = (await f.pool.query("SELECT * FROM budget_transactions WHERE household_id = $1 AND budget_item_id = $2", [h, item.id])).rows;
      expect(rows.length).toBeGreaterThanOrEqual(6);
      await run(h, c => budget.updateBudgetTransaction(c, rows[0].id, { status: "cancelled" }));
      await run(h, c => budget.getBudgetDashboard(c, month));
      expect((await f.pool.query("SELECT status FROM budget_transactions WHERE id = $1", [rows[0].id])).rows[0].status).toBe("cancelled");
    }
  });

  it("confirms a receipt once under concurrency and safely unlinks deleted transactions", async () => {
    const a = await seed(f.a); await seed(f.b);
    const receipt = await run(f.a, c => budget.createBudgetReceiptDraft(c, { raw_text: "Shop\nMilch 5.00\nTotal 5.00" }));
    expect(receipt.lines.find(line => line.isFood)?.suggestedCategoryId).toBe(a.category.id);
    const results = await Promise.all(Array.from({ length: 4 }, () => run(f.a, c => budget.confirmBudgetReceipt(c, receipt.id, { date, amount: 5, category_id: a.category.id }))));
    expect(results.filter(Boolean)).toHaveLength(1);
    await run(f.a, async c => {
      const confirmed = (await budget.getBudgetReceipt(c, receipt.id))!;
      expect(confirmed.transactionId).toBe(results.find(Boolean)!.id);
      await budget.deleteBudgetTransaction(c, confirmed.transactionId!);
      expect(await budget.getBudgetReceipt(c, receipt.id)).toMatchObject({ transactionId: null, status: "parsed" });
    });
  });

  it("initializes recommendations independently and preserves optional FK ownership on deletion", async () => {
    await run(f.a, c => budget.addRecommendedBudgetCategories(c));
    expect(await run(f.b, c => budget.fetchBudgetCategories(c))).toEqual([]);
    expect(await run(f.b, c => budget.addRecommendedBudgetCategories(c))).toMatchObject({ createdCount: 68 });
    const a = await seed(f.a);
    await run(f.a, async c => {
      await budget.ensureBudgetMonth(c, month);
      await budget.deleteBudgetItem(c, a.item.id);
      expect((await queryHouseholdDatabase(c, "budget", "SELECT household_id, budget_item_id FROM budget_transactions WHERE occurrence_key IS NOT NULL")).rows)
        .toEqual([expect.objectContaining({ household_id: f.a, budget_item_id: null })]);
    });
  });

  it("requires explicit membership and module assignment even for admins", async () => {
    await seed(f.a); await seed(f.b);
    expect(await f.run(f.a, "budget", c => budget.fetchBudgetCategories(c), "a-only")).toHaveLength(1);
    for (const [h, subject] of [[f.b, "a-only"], [f.a, "b-only"], [f.a, "admin"], [f.c, "planning-only"]]) {
      await expect(f.run(h, "budget", c => budget.fetchBudgetCategories(c), subject)).rejects.toThrow("Not found");
    }
    await f.pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1 AND module_id = 'budget'", [f.a]);
    await expect(run(f.a, c => budget.fetchBudgetCategories(c))).rejects.toThrow("Not found");
    expect(await run(f.b, c => budget.fetchBudgetCategories(c))).toHaveLength(1);
  });

  it("exports only the selected household as private JSON/CSV and rejects stale or forged requests", async () => {
    const a = await seed(f.a, "A private"), b = await seed(f.b, "B private");
    const id = await login("both", f.a);
    for (const format of ["json", "csv"]) {
      const response = await exportRoute(await request(id, `/api/budget/export?format=${format}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toBe("Cookie");
      const body = await response.text(); expect(body).toContain("A private"); expect(body).not.toContain("B private");
    }
    expect((await categoryRoute.PATCH(await request(id, `/api/budget/categories/${b.category.id}`, "PATCH", { name: "Foreign" }), params(b.category.id))).status).toBe(404);
    expect((await confirmRoute(await request(id, `/api/budget/receipts/${b.receipt.id}/confirm`, "POST", { date, amount: 1, category_id: a.category.id }), params(b.receipt.id))).status).toBe(404);
    expect((await categoriesRoute.POST(await request(id, "/api/budget/categories", "POST", categoryPayload, { "X-Monura-CSRF": "forged" }))).status).toBe(403);
    expect((await categoriesRoute.POST(await request(id, "/api/budget/categories", "POST", categoryPayload, { origin: "https://attacker.invalid" }))).status).toBe(403);
    const stale = await request(id, "/api/budget/categories", "POST", categoryPayload);
    await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision);
    expect((await categoriesRoute.POST(stale)).status).toBe(409);
    expect(await (await exportRoute(await request(id, "/api/budget/export"))).text()).toContain("B private");
    expect((await categoriesRoute.POST(await request(id, "/api/budget/categories", "POST", { ...categoryPayload, household_id: f.a }))).status).toBe(400);
  });
});
