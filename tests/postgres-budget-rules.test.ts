import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as budget from "@/lib/server/modules/budget/service";
import type { HouseholdContext } from "@/lib/server/households/context";
import { BUDGET_MIGRATIONS, BUDGET_OWNED_TABLES } from "@/lib/server/modules/budget/migrations";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";
import {
  ensureDatabase,
  type DatabasePool,
  resetModuleDatabaseReadinessForTesting,
} from "@/lib/server/db";

const describeWithPostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
describeWithPostgres("Budget business rules through household transactions", () => {
  let fixture: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  let pool: DatabasePool;
  beforeAll(async () => { fixture = await postgresPantryPlanningFixture(["budget"]); });
  beforeEach(async test => {
    await fixture.reset(); pool = fixture.pool as unknown as DatabasePool;
    if (/does not rename historical|relabels existing period/.test(test.task.name)) {
      await pool.query(`DROP TABLE ${BUDGET_OWNED_TABLES.join(", ")}`);
      await pool.query("DELETE FROM monura_module_migrations WHERE module_id = 'budget'");
      await pool.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [fixture.a]);
      for (const migration of BUDGET_MIGRATIONS.slice(0, 3)) {
        await migration.up(pool);
        await pool.query("INSERT INTO monura_module_migrations (module_id, version, name, checksum, duration_ms) VALUES ('budget', $1, $2, $3, 0)", [migration.version, migration.name, migration.checksum]);
      }
      resetModuleDatabaseReadinessForTesting("budget");
    }
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => { await fixture?.close(); });
  function bind<Args extends unknown[], Result>(service: (context: HouseholdContext, ...args: Args) => Promise<Result>) {
    return (...args: Args) => fixture.run(fixture.a, "budget", context => service(context, ...args));
  }
  const addRecommendedBudgetCategories = bind(budget.addRecommendedBudgetCategories);
  const createBudgetCategory = bind(budget.createBudgetCategory);
  const createBudgetAccount = bind(budget.createBudgetAccount);
  const createBudgetCreditor = bind(budget.createBudgetCreditor);
  const createBudgetReceiptDraft = bind(budget.createBudgetReceiptDraft);
  const createBudgetItem = bind(budget.createBudgetItem);
  const createBudgetTransaction = bind(budget.createBudgetTransaction);
  const deleteBudgetCategory = bind(budget.deleteBudgetCategory);
  const deleteBudgetTransaction = bind(budget.deleteBudgetTransaction);
  const ensureBudgetMonth = bind(budget.ensureBudgetMonth);
  const fetchBudgetCategories = bind(budget.fetchBudgetCategories);
  const fetchBudgetAccounts = bind(budget.fetchBudgetAccounts);
  const fetchBudgetCreditors = bind(budget.fetchBudgetCreditors);
  const fetchBudgetItems = bind(budget.fetchBudgetItems);
  const fetchBudgetTransactions = bind(budget.fetchBudgetTransactions);
  const getCurrentBudgetPeriod = bind(budget.getCurrentBudgetPeriod);
  const getBudgetPeriod = bind(budget.getBudgetPeriod);
  const getBudgetReceipt = bind(budget.getBudgetReceipt);
  const getBudgetDashboard = bind(budget.getBudgetDashboard);
  const getBudgetOverviewStartMonth = bind(budget.getBudgetOverviewStartMonth);
  const getBudgetYearOverview = bind(budget.getBudgetYearOverview);
  const recordBudgetCreditorPayment = bind(budget.recordBudgetCreditorPayment);
  const updateBudgetCategory = bind(budget.updateBudgetCategory);
  const updateBudgetAccount = bind(budget.updateBudgetAccount);
  const updateBudgetItem = bind(budget.updateBudgetItem);
  const updateBudgetOverviewStartMonth = bind(budget.updateBudgetOverviewStartMonth);
  const updateBudgetPeriod = bind(budget.updateBudgetPeriod);
  const confirmBudgetReceipt = bind(budget.confirmBudgetReceipt);
  async function createCategory(name: string, kind: "income" | "expense" | "saving" | "liability", options: { parentId?: number | null; monthly?: number; targetMonthly?: number; sort?: number } = {}) {
    return createBudgetCategory({
      name,
      parent_id: options.parentId ?? null,
      kind,
      monthly_budget: options.monthly ?? 0,
      yearly_budget: 0,
      target_monthly_budget: options.targetMonthly ?? options.monthly ?? 0,
      target_yearly_budget: 0,
      active: true,
      sort_order: options.sort ?? 0
    });
  }

  async function migrateInsertedLegacyBudgetFixture(): Promise<void> {
    await pool.query(
      `DELETE FROM budget_settings
       WHERE key IN (
         'budget_reset_version',
         'budget_rules_version',
         'budget_period_label_version',
         'budget_recommended_category_defaults_version',
         'budget_category_rollups_version',
         'budget_reserve_account_direction_version'
       )`
    );
    await pool.query(
      "DELETE FROM monura_module_migrations WHERE module_id = 'budget' AND version = 4"
    );
    resetModuleDatabaseReadinessForTesting("budget");
    await ensureDatabase(["budget"]);
    await fixture.grant();
  }

  it("starts with an empty budget instead of seeded demo data", async () => {
    const dashboard = await getBudgetDashboard("2026-07", "current");

    expect(await fetchBudgetCategories()).toEqual([]);
    expect(await fetchBudgetTransactions({ month: "2026-07" })).toEqual([]);
    expect(dashboard.periodStart).toBe("2026-06-25");
    expect(dashboard.periodEnd).toBe("2026-07-24");
    expect(dashboard.safeIncomeRappen).toBe(0);
    expect(dashboard.plannedBudgetRappen).toBe(0);
    expect(dashboard.categories).toEqual([]);
    expect(dashboard.goals).toEqual([]);
    expect(dashboard.accounts).toEqual([]);
    expect(dashboard.creditors).toEqual([]);
  });

  it("adds the recommended category hierarchy on demand with zero budgets and no other demo data", async () => {
    const firstImport = await addRecommendedBudgetCategories();
    const categories = await fetchBudgetCategories();
    const roots = categories.filter((category) => category.parentId === null);
    const categoryNames = categories.map((category) => category.name);
    const housing = roots.find((category) => category.name === "Housing");
    const insurance = roots.find((category) => category.name === "Insurance & Pension");
    const rent = categories.find((category) => category.name === "Rent incl. service charges");

    expect(firstImport).toEqual({ createdCount: 68, skippedCount: 0 });
    expect(categories).toHaveLength(68);
    expect(roots).toHaveLength(12);
    expect(categoryNames).toContain("Base monthly salary");
    expect(categoryNames).toContain("Groceries & Household");
    expect(categoryNames).toContain("Half Fare Travelcard");
    expect(categoryNames).not.toContain("Wohnen");
    expect(categoryNames).not.toContain("Miete inkl. Nebenkosten");
    expect(housing?.monthlyBudgetRappen).toBe(0);
    expect(rent).toMatchObject({ parentId: housing?.id, kind: "expense", monthlyBudgetRappen: 0 });

    const targetDashboard = await getBudgetDashboard("2026-07", "target");
    expect(
      targetDashboard.categories.find((category) => category.categoryId === insurance?.id)?.budgetRappen
    ).toBe(0);
    expect(targetDashboard.goals).toEqual([]);
    expect(targetDashboard.creditors).toEqual([]);
    expect(await fetchBudgetItems()).toEqual([]);
    expect(await fetchBudgetTransactions({ month: "2026-07" })).toEqual([]);

    expect(await addRecommendedBudgetCategories()).toEqual({ createdCount: 0, skippedCount: 68 });
    expect(await fetchBudgetCategories()).toHaveLength(68);
  });

  it("keeps an existing matching category and derives its budget after adding recommended subcategories", async () => {
    const existingHousing = await createCategory("Housing", "expense", {
      monthly: 1_234,
      targetMonthly: 1_500,
      sort: 99
    });

    expect(await addRecommendedBudgetCategories()).toEqual({ createdCount: 67, skippedCount: 1 });

    const categories = await fetchBudgetCategories();
    const housing = categories.find(
      (category) => category.parentId === null && category.name === "Housing"
    );
    expect(housing).toMatchObject({
      id: existingHousing.id,
      monthlyBudgetRappen: 0,
      sortOrder: 99
    });
    expect(categories.filter((category) => category.parentId === existingHousing.id)).toHaveLength(6);
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === existingHousing.id
      )?.budgetRappen
    ).toBe(0);
  });

  it("derives parent budgets from subcategories and blocks direct parent budget edits", async () => {
    const living = await createCategory("Living", "expense", {
      monthly: 1_200,
      targetMonthly: 1_500,
      sort: 10
    });
    const rent = await createCategory("Rent", "expense", {
      parentId: living.id,
      monthly: 800,
      targetMonthly: 900,
      sort: 1
    });
    const utilities = await createCategory("Utilities", "expense", {
      parentId: living.id,
      monthly: 250.5,
      targetMonthly: 300,
      sort: 2
    });

    let categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === living.id)?.monthlyBudgetRappen).toBe(105_050);
    expect(
      (await getBudgetDashboard("2026-07", "current")).categories.find(
        (category) => category.categoryId === living.id
      )?.budgetRappen
    ).toBe(105_050);
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === living.id
      )?.budgetRappen
    ).toBe(120_000);

    await updateBudgetCategory(rent.id, {
      monthly_budget: 850,
      target_monthly_budget: 975
    });

    categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === living.id)?.monthlyBudgetRappen).toBe(110_050);
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === living.id
      )?.budgetRappen
    ).toBe(127_500);
    await expect(
      updateBudgetCategory(living.id, { monthly_budget: 2_000 })
    ).rejects.toThrow("calculated automatically");

    expect(await deleteBudgetCategory(utilities.id)).toBe(true);
    categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === living.id)?.monthlyBudgetRappen).toBe(85_000);
  });

  it("normalizes subcategory budget periods into monthly parent budgets", async () => {
    const insurance = await createCategory("Insurance", "expense", { sort: 10 });
    const annualBill = await createBudgetCategory({
      name: "Annual policy",
      parent_id: insurance.id,
      kind: "expense",
      budget_amount: 300,
      budget_frequency: "yearly",
      target_budget_amount: 240,
      target_budget_frequency: "yearly",
      active: true,
      sort_order: 1
    });
    const semiannualBill = await createBudgetCategory({
      name: "Semiannual policy",
      parent_id: insurance.id,
      kind: "expense",
      budget_amount: 300,
      budget_frequency: "semiannual",
      active: true,
      sort_order: 2
    });

    let categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === annualBill.id)).toMatchObject({
      budgetAmountRappen: 30_000,
      budgetFrequency: "yearly",
      monthlyBudgetRappen: 2_500
    });
    expect(categories.find((category) => category.id === semiannualBill.id)).toMatchObject({
      budgetAmountRappen: 30_000,
      budgetFrequency: "semiannual",
      monthlyBudgetRappen: 5_000
    });
    expect(categories.find((category) => category.id === insurance.id)?.monthlyBudgetRappen).toBe(7_500);
    expect(
      (await getBudgetDashboard("2026-07", "current")).categories.find(
        (category) => category.categoryId === insurance.id
      )?.budgetRappen
    ).toBe(7_500);
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === insurance.id
      )?.budgetRappen
    ).toBe(7_000);

    await updateBudgetCategory(annualBill.id, {
      budget_amount: 600,
      budget_frequency: "semiannual",
      target_budget_amount: 1_200,
      target_budget_frequency: "yearly"
    });

    categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === annualBill.id)).toMatchObject({
      budgetAmountRappen: 60_000,
      budgetFrequency: "semiannual",
      monthlyBudgetRappen: 10_000
    });
    expect(categories.find((category) => category.id === insurance.id)?.monthlyBudgetRappen).toBe(15_000);
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === insurance.id
      )?.budgetRappen
    ).toBe(15_000);

    await expect(
      updateBudgetCategory(semiannualBill.id, { budget_frequency: "one_time" })
    ).rejects.toThrow("budget_frequency must be one of");
  });

  it("keeps an annual expense overrun visible after recording the paid invoice", async () => {
    const insurance = await createCategory("Insurance", "expense", { sort: 10 });
    const carInsurance = await createBudgetCategory({
      name: "Car insurance",
      parent_id: insurance.id,
      kind: "expense",
      budget_amount: 1_860,
      budget_frequency: "yearly",
      active: true,
      sort_order: 1
    });

    await createBudgetTransaction({
      date: "2027-07-01",
      amount: 2_000,
      category_id: carInsurance.id,
      merchant: "Insurer",
      payment_method: "Invoice",
      source: "manual",
      description: "Annual car insurance",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });

    const overview = await getBudgetYearOverview("2027", "current");
    const julyDashboard = await getBudgetDashboard("2027-07", "current");
    const insuranceSummary = overview.categories.find((category) => category.categoryId === insurance.id);

    expect(julyDashboard).toMatchObject({
      spentRappen: 0,
      budgetRemainingRappen: 15_500
    });
    expect(julyDashboard.categories.find((category) => category.categoryId === insurance.id)).toMatchObject({
      actualRappen: 0,
      subcategories: [expect.objectContaining({ categoryId: carInsurance.id, actualRappen: 0 })]
    });
    expect(julyDashboard.recentTransactions).toEqual([
      expect.objectContaining({ amountRappen: 200_000, categoryId: carInsurance.id })
    ]);
    expect(overview).toMatchObject({
      plannedBudgetRappen: 186_000,
      spentRappen: 200_000,
      budgetRemainingRappen: -14_000,
      budgetProgressPercent: 107.5
    });
    expect(insuranceSummary?.subcategories).toEqual([
      expect.objectContaining({
        categoryId: carInsurance.id,
        budgetRappen: 186_000,
        actualRappen: 200_000,
        remainingRappen: -14_000,
        progressPercent: 107.5,
        tone: "red"
      })
    ]);
  });

  it("does not rename historical German recommendations during startup", async () => {
    const now = "2026-07-06T12:00:00Z";
    const created = await pool.query<{ id: number }>(
      `INSERT INTO budget_categories
         (name, parent_id, kind, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
       VALUES ('Wohnen', NULL, 'expense', 255940, 0, TRUE, 10, $1, $1)
       RETURNING id`,
      [now]
    );
    const housingId = Number(created.rows[0]!.id);
    await pool.query(
      `INSERT INTO budget_category_plans
         (category_id, scenario, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
       VALUES
         ($1, 'current', 255940, 0, $2, $2),
         ($1, 'target', 255940, 0, $2, $2)`,
      [housingId, now]
    );
    for (const [index, name] of [
      "Miete inkl. Nebenkosten",
      "Strom",
      "Internet",
      "TV",
      "Serafe",
      "Parkplatz"
    ].entries()) {
      await pool.query(
        `INSERT INTO budget_categories
           (name, parent_id, kind, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
         VALUES ($1, $2, 'expense', 0, 0, TRUE, $3, $4, $4)`,
        [name, housingId, index, now]
      );
    }

    await migrateInsertedLegacyBudgetFixture();
    const categories = await fetchBudgetCategories();
    expect(categories.find((category) => category.id === housingId)).toMatchObject({
      name: "Wohnen",
      monthlyBudgetRappen: 0
    });
    expect(categories.find((category) => category.name === "Miete inkl. Nebenkosten")).toMatchObject({
      parentId: housingId,
      kind: "expense"
    });
    expect(categories.find((category) => category.name === "Housing")).toBeUndefined();
    expect(categories.find((category) => category.name === "Rent incl. service charges")).toBeUndefined();
    expect(
      (await getBudgetDashboard("2026-07", "target")).categories.find(
        (category) => category.categoryId === housingId
      )?.budgetRappen
    ).toBe(0);
  });

  it("lets users build categories from scratch and groups child bookings under the root budget", async () => {
    const living = await createCategory("Wohnen", "expense", { sort: 10 });
    const rent = await createCategory("Miete", "expense", {
      parentId: living.id,
      monthly: 1_200,
      targetMonthly: 1_350,
      sort: 1
    });
    const income = await createCategory("Einkommen", "income", { sort: 20 });
    const salary = await createCategory("Lohn", "income", {
      parentId: income.id,
      monthly: 5_000,
      sort: 1
    });

    await createBudgetTransaction({
      date: "2026-06-26",
      amount: 800,
      category_id: rent.id,
      merchant: "Vermieter",
      payment_method: "Banküberweisung",
      source: "manual",
      description: "Miete Juni",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });
    await createBudgetTransaction({
      date: "2026-06-25",
      amount: 5_000,
      category_id: salary.id,
      merchant: "Arbeitgeber",
      payment_method: "Banküberweisung",
      source: "manual",
      description: "Lohn Juni",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: true
    });

    const dashboard = await getBudgetDashboard("2026-07", "current");

    expect(dashboard.safeIncomeRappen).toBe(500_000);
    expect(dashboard.actualRevenueRappen).toBe(500_000);
    expect(dashboard.spentRappen).toBe(80_000);
    expect(dashboard.categories).toHaveLength(1);
    expect(dashboard.categories[0]).toMatchObject({
      categoryName: "Wohnen",
      budgetRappen: 120_000,
      actualRappen: 80_000
    });
  });

  it("builds a yearly budget overview from salary-cycle months", async () => {
    const living = await createCategory("Housing", "expense", { monthly: 1_000, sort: 10 });
    const groceriesRoot = await createCategory("Household", "expense", { sort: 20 });
    const supermarket = await createCategory("Supermarket", "expense", {
      parentId: groceriesRoot.id,
      monthly: 500,
      sort: 1
    });
    const income = await createCategory("Income", "income", { monthly: 5_000, sort: 30 });

    await createBudgetTransaction({
      date: "2026-01-10",
      amount: 5_000,
      category_id: income.id,
      merchant: "Employer",
      payment_method: "Bank transfer",
      source: "manual",
      description: "January salary",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: true
    });
    await createBudgetTransaction({
      date: "2026-01-12",
      amount: 900,
      category_id: living.id,
      merchant: "Landlord",
      payment_method: "Bank transfer",
      source: "manual",
      description: "Rent",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });
    await createBudgetTransaction({
      date: "2026-02-03",
      amount: 120,
      category_id: supermarket.id,
      merchant: "Coop",
      payment_method: "Debit card",
      source: "manual",
      description: "Groceries",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });
    await createBudgetTransaction({
      date: "2025-12-20",
      amount: 50,
      category_id: living.id,
      merchant: "Prior year",
      payment_method: "Debit card",
      source: "manual",
      description: "Outside 2026 salary cycle",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });

    const overview = await getBudgetYearOverview("2026", "current");

    expect(overview.startMonth).toBe(1);
    expect(overview.endMonth).toBe(12);
    expect(overview.periodStart).toBe("2025-12-25");
    expect(overview.periodEnd).toBe("2026-12-24");
    expect(overview.months).toHaveLength(12);
    expect(overview.safeIncomeRappen).toBe(6_000_000);
    expect(overview.plannedBudgetRappen).toBe(1_800_000);
    expect(overview.actualRevenueRappen).toBe(500_000);
    expect(overview.spentRappen).toBe(102_000);
    expect(overview.actualBalanceRappen).toBe(398_000);
    expect(overview.months[0]).toMatchObject({
      month: "2026-01",
      actualRevenueRappen: 500_000,
      spentRappen: 90_000
    });
    expect(overview.months[1]).toMatchObject({
      month: "2026-02",
      spentRappen: 12_000
    });
    expect(overview.categories.find((category) => category.categoryName === "Housing")).toMatchObject({
      budgetRappen: 1_200_000,
      actualRappen: 90_000
    });
    expect(overview.categories.find((category) => category.categoryName === "Household")).toMatchObject({
      budgetRappen: 600_000,
      actualRappen: 12_000,
      subcategories: [
        expect.objectContaining({
          categoryName: "Supermarket",
          actualRappen: 12_000
        })
      ]
    });

    const juneOverview = await getBudgetYearOverview("2026", "current", "6");
    expect(juneOverview.startMonth).toBe(6);
    expect(juneOverview.periodStart).toBe("2026-05-25");
    expect(juneOverview.periodEnd).toBe("2026-12-24");
    expect(juneOverview.months.map((summary) => summary.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12"
    ]);
    expect(juneOverview.plannedBudgetRappen).toBe(1_050_000);
    expect(juneOverview.spentRappen).toBe(0);

    await expect(getBudgetYearOverview("2026-01", "current")).rejects.toThrow("YYYY format");
    await expect(getBudgetYearOverview("2026", "current", "13")).rejects.toThrow("1 to 12");
  });

  it("persists the overview start month and keeps full yearly category targets", async () => {
    const insurance = await createCategory("Insurance", "expense", { sort: 10 });
    const annualPolicy = await createBudgetCategory({
      name: "Annual policy",
      parent_id: insurance.id,
      kind: "expense",
      budget_amount: 1_860,
      budget_frequency: "yearly",
      active: true,
      sort_order: 1
    });

    expect(await getBudgetOverviewStartMonth()).toBe(1);
    expect(await updateBudgetOverviewStartMonth({ start_month: 7 })).toBe(7);
    expect(await getBudgetOverviewStartMonth()).toBe(7);

    const overview = await getBudgetYearOverview("2026", "current");
    const insuranceSummary = overview.categories.find((category) => category.categoryId === insurance.id);

    expect(overview.startMonth).toBe(7);
    expect(overview.months).toHaveLength(6);
    expect(overview.months.every((month) => month.plannedBudgetRappen === 15_500)).toBe(true);
    expect(overview.plannedBudgetRappen).toBe(186_000);
    expect(overview.budgetRemainingRappen).toBe(186_000);
    expect(insuranceSummary).toMatchObject({
      budgetRappen: 186_000,
      monthlyBudgetRappen: 15_500,
      subcategories: [
        expect.objectContaining({
          categoryId: annualPolicy.id,
          budgetRappen: 186_000,
          monthlyBudgetRappen: 15_500
        })
      ]
    });

    await expect(updateBudgetOverviewStartMonth({})).rejects.toThrow("start_month is required");
    await expect(updateBudgetOverviewStartMonth({ start_month: 13 })).rejects.toThrow("1 to 12");
  });

  it("validates category hierarchy rules and allows recurring rules to be relinked", async () => {
    const living = await createCategory("Wohnen", "expense", { monthly: 1_000, sort: 10 });
    const rent = await createCategory("Miete", "expense", { parentId: living.id, sort: 1 });
    const mobility = await createCategory("Mobilität", "expense", { monthly: 300, sort: 20 });
    const fuel = await createCategory("Benzin", "expense", { parentId: mobility.id, sort: 1 });

    await expect(
      createCategory("Falsche Unterkategorie", "saving", { parentId: living.id })
    ).rejects.toThrow("same kind");

    await expect(
      createCategory("Zu tief", "expense", { parentId: fuel.id })
    ).rejects.toThrow("root categories");

    const item = await createBudgetItem({
      name: "Tankkarte",
      category_id: fuel.id,
      amount: 100,
      frequency: "monthly",
      due_day: 5,
      due_month: null,
      start_date: "2026-01-01",
      end_date: null,
      payment_method: "Kreditkarte",
      auto_book: false,
      is_active: true,
      notes: ""
    });

    const updated = await updateBudgetItem(item.id, {
      category_id: rent.id,
      due_day: 7,
      auto_book: true
    });

    expect(updated?.categoryId).toBe(rent.id);
    expect(updated?.categoryName).toBe("Miete");
    expect(updated?.dueDay).toBe(7);
    expect(updated?.autoBook).toBe(true);
  });

  it("generates each recurring cost only once per month and counts paid spending", async () => {
    const living = await createCategory("Wohnen", "expense", { monthly: 1_500, sort: 10 });
    const groceriesRoot = await createCategory("Haushalt", "expense", { monthly: 500, sort: 20 });
    const supermarket = await createCategory("Supermarkt", "expense", { parentId: groceriesRoot.id, sort: 1 });

    await ensureBudgetMonth("2026-06");
    const once = await fetchBudgetTransactions({ month: "2026-07" });
    await ensureBudgetMonth("2026-06");
    const twice = await fetchBudgetTransactions({ month: "2026-07" });
    const beforeManualExpense = await getBudgetDashboard("2026-07", "current");

    expect(living.name).toBe("Wohnen");
    expect(twice).toHaveLength(once.length);
    expect(beforeManualExpense.actualRevenueRappen).toBe(0);
    await createBudgetTransaction({
      date: "2026-06-26",
      amount: 34.5,
      category_id: supermarket.id,
      merchant: "Coop",
      payment_method: "Debitkarte",
      source: "manual",
      description: "Wocheneinkauf",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: false
    });

    const dashboard = await getBudgetDashboard("2026-07", "current");
    expect(dashboard.spentRappen).toBe(beforeManualExpense.spentRappen + 3_450);
    const householdSummary = dashboard.categories.find((category) => category.categoryName === "Haushalt");
    expect(householdSummary?.actualRappen).toBe(3_450);
    expect(householdSummary?.subcategories).toEqual([
      expect.objectContaining({
        categoryName: "Supermarkt",
        actualRappen: 3_450
      })
    ]);
  });

  it("uses due days, posts automatic rules, and keeps revenue separate from costs", async () => {
    const living = await createCategory("Wohnen", "expense", { monthly: 1_000, sort: 10 });
    const rent = await createCategory("Miete", "expense", { parentId: living.id, monthly: 1_000, sort: 1 });
    const income = await createCategory("Einkommen", "income", { monthly: 5_000, sort: 20 });
    const salary = await createCategory("Lohn", "income", { parentId: income.id, monthly: 5_000, sort: 1 });

    await createBudgetItem({
      name: "Test rent",
      category_id: rent.id,
      amount: 10,
      frequency: "monthly",
      due_day: 15,
      due_month: null,
      start_date: "2025-01-01",
      end_date: null,
      payment_method: "LSV",
      auto_book: true,
      is_active: true,
      notes: ""
    });
    await createBudgetItem({
      name: "Automatic allowance",
      category_id: salary.id,
      amount: 400,
      frequency: "monthly",
      due_day: 20,
      due_month: null,
      start_date: "2025-01-01",
      end_date: null,
      payment_method: "Banküberweisung",
      auto_book: true,
      is_active: true,
      notes: ""
    });
    await createBudgetItem({
      name: "Future automatic cost",
      category_id: rent.id,
      amount: 25,
      frequency: "monthly",
      due_day: 12,
      due_month: null,
      start_date: "2099-01-01",
      end_date: null,
      payment_method: "LSV",
      auto_book: true,
      is_active: true,
      notes: ""
    });
    await createBudgetTransaction({
      date: "2025-02-25",
      amount: 7_200,
      category_id: salary.id,
      merchant: "Employer",
      payment_method: "Banküberweisung",
      source: "manual",
      description: "Salary",
      notes: "",
      status: "paid",
      is_budget_relevant: true,
      is_tax_relevant: true
    });

    const transactions = await fetchBudgetTransactions({ month: "2025-03" });
    const rentTransaction = transactions.find((entry) => entry.merchant === "Test rent");
    const automaticRevenue = transactions.find((entry) => entry.merchant === "Automatic allowance");
    const dashboard = await getBudgetDashboard("2025-03", "current");
    const futureTransactions = await fetchBudgetTransactions({ month: "2099-02" });
    const futureCost = futureTransactions.find((entry) => entry.merchant === "Future automatic cost");

    expect(rentTransaction?.occurredOn).toBe("2025-03-15");
    expect(rentTransaction?.status).toBe("paid");
    expect(automaticRevenue?.occurredOn).toBe("2025-03-20");
    expect(automaticRevenue?.status).toBe("paid");
    expect(futureCost?.occurredOn).toBe("2099-02-12");
    expect(futureCost?.status).toBe("planned");
    expect(dashboard.spentRappen).toBe(1_000);
    expect(dashboard.plannedRevenueRappen).toBe(40_000);
    expect(dashboard.actualRevenueRappen).toBe(760_000);
    expect(dashboard.actualBalanceRappen).toBe(759_000);
    expect(dashboard.budgetRemainingRappen).toBe(99_000);
  });

  it("requires receipt review before creating an expense transaction", async () => {
    const groceriesRoot = await createCategory("Groceries & Household", "expense", { monthly: 500, sort: 10 });
    const supermarket = await createCategory("Supermarket", "expense", { parentId: groceriesRoot.id, sort: 1 });
    const draft = await createBudgetReceiptDraft({
      file_name: "coop.txt",
      raw_text: "Coop\n22.06.2026\nBrot 4.90\nTotal 4.90"
    });

    expect(draft.status).toBe("parsed");
    expect(draft.lines.find((line) => line.name.includes("Brot"))?.suggestedCategoryId).toBe(supermarket.id);
    expect((await fetchBudgetTransactions({ month: "2026-07" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(0);

    const transaction = await confirmBudgetReceipt(draft.id, {
      date: "2026-06-26",
      amount: 4.9,
      category_id: supermarket.id,
      merchant: "Coop",
      payment_method: "Debit card",
      notes: ""
    });

    expect(transaction?.source).toBe("receipt_ocr");
    expect((await fetchBudgetTransactions({ month: "2026-07" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(1);

    expect(await deleteBudgetTransaction(transaction!.id)).toBe(true);
    expect((await getBudgetReceipt(draft.id))?.status).toBe("parsed");
    expect((await fetchBudgetTransactions({ month: "2026-07" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(0);
  });

  it("records creditor payments against an explicitly selected category", async () => {
    const debt = await createCategory("Schulden", "liability", { monthly: 0, sort: 10 });
    const creditor = await createBudgetCreditor({
      name: "Privatdarlehen",
      creditor_name: "Familie",
      original_amount: 500,
      open_amount: 500,
      monthly_payment: 0,
      is_budgeted: false,
      start_date: null,
      status: "open",
      notes: ""
    });

    const updatedCreditor = await recordBudgetCreditorPayment(creditor.id, {
      amount: 125,
      date: "2026-06-26",
      category_id: debt.id,
      notes: "Teilrückzahlung"
    });

    expect(updatedCreditor?.openRappen).toBe(37_500);
    const transaction = (await fetchBudgetTransactions({ month: "2026-07" })).find((entry) => entry.merchant === "Privatdarlehen");
    expect(transaction?.categoryId).toBe(debt.id);

    expect(await deleteBudgetTransaction(transaction!.id)).toBe(true);
    expect((await fetchBudgetCreditors()).find((entry) => entry.id === creditor.id)?.openRappen).toBe(50_000);
  });

  it("supports an exact salary-cycle start for every budget month", async () => {
    expect(await getBudgetPeriod("2026-07")).toEqual({
      month: "2026-07",
      startDate: "2026-06-25",
      endDate: "2026-07-24"
    });
    expect(await getBudgetPeriod("2026-01")).toEqual({
      month: "2026-01",
      startDate: "2025-12-25",
      endDate: "2026-01-24"
    });

    await updateBudgetPeriod("2026-07", { start_date: "2026-06-24" });
    await updateBudgetPeriod("2026-08", { start_date: "2026-07-23" });

    expect(await getBudgetPeriod("2026-07")).toEqual({
      month: "2026-07",
      startDate: "2026-06-24",
      endDate: "2026-07-22"
    });

    await expect(
      updateBudgetPeriod("2026-07", { start_date: "2026-05-25" })
    ).rejects.toThrow("keep budget periods chronological");
    await expect(
      updateBudgetPeriod("2026-07", { start_date: "2026-07-23" })
    ).rejects.toThrow("keep budget periods chronological");
  });

  it("resolves the current budget month from configured period start dates", async () => {
    expect(await getCurrentBudgetPeriod("2026-07-24")).toEqual({
      month: "2026-07",
      startDate: "2026-06-25",
      endDate: "2026-07-24"
    });
    expect(await getCurrentBudgetPeriod("2026-07-25")).toEqual({
      month: "2026-08",
      startDate: "2026-07-25",
      endDate: "2026-08-24"
    });

    await updateBudgetPeriod("2026-08", { start_date: "2026-07-24" });

    expect(await getCurrentBudgetPeriod("2026-07-23")).toEqual({
      month: "2026-07",
      startDate: "2026-06-25",
      endDate: "2026-07-23"
    });
    expect(await getCurrentBudgetPeriod("2026-07-28")).toEqual({
      month: "2026-08",
      startDate: "2026-07-24",
      endDate: "2026-08-24"
    });
  });

  it("tracks reserve account credits from transfers and debits from annual payments", async () => {
    const savings = await createCategory("Annual reserve transfer", "saving");
    const insurance = await createCategory("Car insurance", "expense");
    const account = await createBudgetAccount({
      name: "Annual expenses account",
      initial_amount: 100,
      notes: "Taxes and insurance"
    });

    const transfer = await createBudgetItem({
      name: "Monthly reserve transfer", category_id: savings.id, account_id: account.id,
      account_entry_type: "debit", amount: 50, frequency: "monthly", due_day: 1,
      due_month: null, start_date: "2026-07-01", end_date: null, payment_method: "Bank transfer",
      auto_book: true, is_active: true, notes: ""
    });
    await ensureBudgetMonth("2026-07");
    expect((await fetchBudgetItems())[0]).toMatchObject({ accountEntryType: "credit" });
    expect((await fetchBudgetAccounts())[0]).toMatchObject({ id: account.id, currentRappen: 15_000, plannedTransferRappen: 0 });
    expect((await getBudgetDashboard("2026-07", "current")).accounts[0]).toMatchObject({
      id: account.id,
      currentRappen: 15_000,
      plannedTransferRappen: 5_000
    });

    const annualPayment = await createBudgetTransaction({
      date: "2026-07-10", amount: 80, category_id: insurance.id, account_id: account.id,
      account_entry_type: "debit", merchant: "Insurance", payment_method: "Bank transfer",
      source: "manual", description: "Annual car insurance", notes: "", status: "paid",
      is_budget_relevant: true, is_tax_relevant: false
    });
    expect((await fetchBudgetAccounts())[0]).toMatchObject({ currentRappen: 7_000 });

    await updateBudgetAccount(account.id, { initial_amount: 125 });
    expect((await fetchBudgetAccounts())[0]).toMatchObject({ initialRappen: 12_500, currentRappen: 9_500 });

    await updateBudgetItem(transfer.id, { account_id: null, account_entry_type: null });
    await deleteBudgetTransaction(annualPayment.id);
    expect((await fetchBudgetAccounts())[0]).toMatchObject({ currentRappen: 17_500 });
  });

  it("excludes reserve-account deposits from annual spending while retaining the final bill", async () => {
    // The expected balance includes only July's automatically booked reserve transfer.
    // A yearly read also books later due transfers when the real clock advances.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-15T12:00:00Z"));
    const household = await createCategory("Housing", "expense", { sort: 10 });
    const serafe = await createBudgetCategory({
      name: "Serafe", parent_id: household.id, kind: "expense", budget_amount: 360,
      budget_frequency: "yearly", active: true, sort_order: 1
    });
    const account = await createBudgetAccount({ name: "Reserve", initial_amount: 0, notes: "" });
    await createBudgetItem({
      name: "Monthly Serafe reserve", category_id: serafe.id, account_id: account.id,
      account_entry_type: "credit", amount: 30, frequency: "monthly", due_day: 1,
      due_month: null, start_date: "2026-07-01", end_date: null, payment_method: "Bank transfer",
      auto_book: true, is_active: true, notes: ""
    });

    const dashboard = await getBudgetDashboard("2026-07", "current");
    await createBudgetTransaction({
      date: "2026-07-10", amount: 360, category_id: serafe.id, account_id: account.id,
      account_entry_type: "debit", merchant: "Serafe", payment_method: "Bank transfer",
      source: "manual", description: "Annual Serafe bill", notes: "", status: "paid",
      is_budget_relevant: true, is_tax_relevant: false
    });
    const yearlyOverview = await getBudgetYearOverview("2026", "current");
    const housingSummary = dashboard.categories.find((category) => category.categoryId === household.id);

    expect(dashboard.spentRappen).toBe(3_000);
    expect(housingSummary?.subcategories).toEqual([
      expect.objectContaining({ categoryId: serafe.id, actualRappen: 3_000, remainingRappen: 0 })
    ]);
    expect((await fetchBudgetAccounts())[0]).toMatchObject({ currentRappen: -33_000 });
    expect(yearlyOverview).toMatchObject({
      spentRappen: 36_000,
      budgetRemainingRappen: 0,
      actualBalanceRappen: -36_000
    });
    expect(yearlyOverview.months.find((month) => month.month === "2026-07")).toMatchObject({
      spentRappen: 3_000,
      actualBalanceRappen: -3_000
    });
    expect(yearlyOverview.categories.find((category) => category.categoryId === household.id)?.actualRappen).toBe(36_000);
  });

  it("keeps manual reserve-account credits visible in monthly Budget vs. Actual", async () => {
    const household = await createCategory("Housing", "expense", { sort: 10 });
    const serafe = await createBudgetCategory({
      name: "Serafe", parent_id: household.id, kind: "expense", budget_amount: 360,
      budget_frequency: "yearly", active: true, sort_order: 1
    });
    const account = await createBudgetAccount({ name: "Reserve", initial_amount: 0, notes: "" });
    await createBudgetTransaction({
      date: "2026-07-10", amount: 30, category_id: serafe.id, account_id: account.id,
      account_entry_type: "credit", merchant: "Self", payment_method: "Bank transfer",
      source: "manual", description: "Monthly Serafe reserve", notes: "", status: "paid",
      is_budget_relevant: true, is_tax_relevant: false
    });

    const dashboard = await getBudgetDashboard("2026-07", "current");
    const yearlyOverview = await getBudgetYearOverview("2026", "current");

    expect(dashboard).toMatchObject({ spentRappen: 3_000, budgetRemainingRappen: 0 });
    expect(dashboard.categories.find((category) => category.categoryId === household.id)?.subcategories).toEqual([
      expect.objectContaining({ categoryId: serafe.id, actualRappen: 3_000 })
    ]);
    expect(yearlyOverview).toMatchObject({ spentRappen: 0, budgetRemainingRappen: 36_000 });
    expect(yearlyOverview.categories.find((category) => category.categoryId === household.id)?.subcategories).toEqual([
      expect.objectContaining({ categoryId: serafe.id, actualRappen: 0 })
    ]);
    expect(yearlyOverview.months.find((month) => month.month === "2026-07")).toMatchObject({
      spentRappen: 3_000,
      actualBalanceRappen: -3_000
    });
  });

  it("relabels existing period overrides by their ending month", async () => {
    await pool.query(
      `INSERT INTO budget_periods (month_key, start_date, created_at, updated_at)
       VALUES
         ('2026-06', '2026-06-24', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
         ('2026-07', '2026-07-23', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    );

    await migrateInsertedLegacyBudgetFixture();
    expect(await getBudgetPeriod("2026-07")).toEqual({
      month: "2026-07",
      startDate: "2026-06-24",
      endDate: "2026-07-22"
    });
    const migrated = await pool.query(
      "SELECT month_key, start_date FROM budget_periods ORDER BY month_key"
    );
    expect(migrated.rows).toEqual([
      { month_key: "2026-07", start_date: "2026-06-24" },
      { month_key: "2026-08", start_date: "2026-07-23" }
    ]);
  });
});
