import { newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createBudgetReceiptDraft,
  createBudgetTransaction,
  ensureBudgetMonth,
  fetchBudgetCategories,
  fetchBudgetTransactions,
  getBudgetDashboard,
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

  it("seeds the current and target plans from the budget briefing", async () => {
    const current = await getBudgetDashboard("2026-06", "current");
    const target = await getBudgetDashboard("2026-06", "target");

    expect(current.safeIncomeRappen).toBe(720_000);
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

    expect(twice).toHaveLength(once.length);
    await createBudgetTransaction({
      date: "2026-06-22",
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
    expect(dashboard.spentRappen).toBe(3_450);
    expect(dashboard.categories.find((category) => category.categoryName === "Lebensmittel & Haushalt")?.actualRappen).toBe(3_450);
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
      date: "2026-06-22",
      amount: 4.9,
      category_id: supermarket.id,
      merchant: "Coop",
      payment_method: "Debitkarte",
      notes: ""
    });

    expect(transaction?.source).toBe("receipt_ocr");
    expect((await fetchBudgetTransactions({ month: "2026-06" })).filter((entry) => entry.source === "receipt_ocr")).toHaveLength(1);
  });
});
