import { newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createBudgetReceiptDraft,
  createBudgetItem,
  createBudgetTransaction,
  deleteBudgetTransaction,
  ensureBudgetMonth,
  fetchBudgetCategories,
  fetchBudgetTransactions,
  getBudgetPeriod,
  getBudgetReceipt,
  getBudgetDashboard,
  updateBudgetPeriod,
  confirmBudgetReceipt
} from "@/lib/server/budget-service";
import { ensureDatabase, type DatabasePool, setDatabasePoolForTesting } from "@/lib/server/db";

describe("budget service", () => {
  let pool: DatabasePool & { end?: () => Promise<void> };

  beforeEach(async () => {
    const memoryDb = newDb();
    const adapter = memoryDb.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool & { end?: () => Promise<void> };
    setDatabasePoolForTesting(pool);
    await ensureDatabase();
  });

  afterEach(async () => {
    if (pool.end) await pool.end();
    setDatabasePoolForTesting(null);
  });

  it("seeds the documented current and target plans", async () => {
    const current = await getBudgetDashboard("2026-06", "current");
    const target = await getBudgetDashboard("2026-06", "target");

    expect(current.safeIncomeRappen).toBe(720_000);
    expect(current.periodStart).toBe("2026-06-25");
    expect(current.periodEnd).toBe("2026-07-24");
    expect(current.plannedBudgetRappen).toBe(716_540);
    expect(current.unallocatedRappen).toBe(3_460);
    expect(target.plannedBudgetRappen).toBe(722_355);
    expect(current.goals.find((goal) => goal.name === "Notgroschen")?.currentRappen).toBe(100_000);
    expect(current.creditors[0]?.openRappen).toBe(500_000);
  });

  it("generates each recurring cost only once per month and counts paid spending", async () => {
    await ensureBudgetMonth("2026-06");
    const once = await fetchBudgetTransactions({ month: "2026-06" });
    await ensureBudgetMonth("2026-06");
    const twice = await fetchBudgetTransactions({ month: "2026-06" });
    const categories = await fetchBudgetCategories();
    const supermarket = categories.find((category) => category.name === "Supermarkt")!;
    const beforeManualExpense = await getBudgetDashboard("2026-06", "current");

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

    const dashboard = await getBudgetDashboard("2026-06", "current");
    expect(dashboard.spentRappen).toBe(beforeManualExpense.spentRappen + 3_450);
    expect(dashboard.categories.find((category) => category.categoryName === "Lebensmittel & Haushalt")?.actualRappen).toBe(3_450);
  });

  it("uses due days, posts automatic rules, and keeps revenue separate from costs", async () => {
    const categories = await fetchBudgetCategories();
    const rent = categories.find((category) => category.name === "Miete inkl. Nebenkosten")!;
    const salary = categories.find((category) => category.name === "Sicherer Monatslohn")!;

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

    const transactions = await fetchBudgetTransactions({ month: "2025-02" });
    const rentTransaction = transactions.find((entry) => entry.merchant === "Test rent");
    const automaticRevenue = transactions.find((entry) => entry.merchant === "Automatic allowance");
    const dashboard = await getBudgetDashboard("2025-02", "current");
    const futureTransactions = await fetchBudgetTransactions({ month: "2099-01" });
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
  });

  it("requires receipt review before creating an expense transaction", async () => {
    const categories = await fetchBudgetCategories();
    const supermarket = categories.find((category) => category.name === "Supermarkt")!;
    const draft = await createBudgetReceiptDraft({
      file_name: "coop.txt",
      raw_text: "Coop\n22.06.2026\nTomaten 4.90\nTotal 4.90"
    });

    expect(draft.status).toBe("parsed");
    expect((await fetchBudgetTransactions({ month: "2026-06" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(0);

    const transaction = await confirmBudgetReceipt(draft.id, {
      date: "2026-06-26",
      amount: 4.9,
      category_id: supermarket.id,
      merchant: "Coop",
      payment_method: "Debitkarte",
      notes: ""
    });

    expect(transaction?.source).toBe("receipt_ocr");
    expect((await fetchBudgetTransactions({ month: "2026-06" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(1);

    expect(await deleteBudgetTransaction(transaction!.id)).toBe(true);
    expect((await getBudgetReceipt(draft.id))?.status).toBe("parsed");
    expect((await fetchBudgetTransactions({ month: "2026-06" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(0);
  });

  it("supports an exact salary-cycle start for every budget month", async () => {
    expect(await getBudgetPeriod("2026-06")).toEqual({
      month: "2026-06",
      startDate: "2026-06-25",
      endDate: "2026-07-24"
    });

    await updateBudgetPeriod("2026-06", { start_date: "2026-06-24" });
    await updateBudgetPeriod("2026-07", { start_date: "2026-07-23" });

    expect(await getBudgetPeriod("2026-06")).toEqual({
      month: "2026-06",
      startDate: "2026-06-24",
      endDate: "2026-07-22"
    });
  });
});
