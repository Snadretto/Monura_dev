import { describe, expect, it } from "vitest";

import {
  filterBudgetTransactions,
  getBudgetTransactionPaymentMethods,
  NO_PAYMENT_METHOD_FILTER
} from "@/lib/client/budget-transaction-filters";
import type { BudgetCategory, BudgetTransaction } from "@/lib/types";

const categories = [
  { id: 1, name: "Household", parentId: null },
  { id: 2, name: "Groceries", parentId: 1 },
  { id: 3, name: "Transport", parentId: null }
] as BudgetCategory[];

const transactions = [
  { id: 1, categoryId: 1, paymentMethod: "Invoice", occurredOn: "2026-07-01" },
  { id: 2, categoryId: 2, paymentMethod: "Debit card", occurredOn: "2026-07-02" },
  { id: 3, categoryId: 3, paymentMethod: "", occurredOn: "2026-07-02" }
] as BudgetTransaction[];

describe("budget transaction filters", () => {
  it("matches both a primary category and its subcategories", () => {
    const result = filterBudgetTransactions(transactions, categories, {
      rootCategoryId: "1",
      paymentMethod: "",
      occurredOn: ""
    });

    expect(result.map((transaction) => transaction.id)).toEqual([1, 2]);
  });

  it("combines payment method and exact date filters", () => {
    const result = filterBudgetTransactions(transactions, categories, {
      rootCategoryId: "",
      paymentMethod: "Debit card",
      occurredOn: "2026-07-02"
    });

    expect(result.map((transaction) => transaction.id)).toEqual([2]);
  });

  it("can find missing payment methods and builds sorted filter options", () => {
    const result = filterBudgetTransactions(transactions, categories, {
      rootCategoryId: "",
      paymentMethod: NO_PAYMENT_METHOD_FILTER,
      occurredOn: ""
    });

    expect(result.map((transaction) => transaction.id)).toEqual([3]);
    expect(getBudgetTransactionPaymentMethods(transactions)).toEqual(["Debit card", "Invoice"]);
  });
});
