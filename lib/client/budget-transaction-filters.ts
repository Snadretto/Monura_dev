import type { BudgetCategory, BudgetTransaction } from "@/lib/types";

export const NO_PAYMENT_METHOD_FILTER = "__none__";

export type BudgetTransactionFilters = {
  rootCategoryId: string;
  paymentMethod: string;
  occurredOn: string;
};

export function filterBudgetTransactions(
  transactions: BudgetTransaction[],
  categories: BudgetCategory[],
  filters: BudgetTransactionFilters
): BudgetTransaction[] {
  const categoryMap = new Map(categories.map((category) => [category.id, category]));

  return transactions.filter((transaction) => {
    if (filters.rootCategoryId) {
      const category = categoryMap.get(transaction.categoryId);
      const rootCategoryId = category?.parentId ?? category?.id;
      if (String(rootCategoryId ?? "") !== filters.rootCategoryId) return false;
    }

    if (filters.paymentMethod === NO_PAYMENT_METHOD_FILTER) {
      if (transaction.paymentMethod.trim()) return false;
    } else if (filters.paymentMethod && transaction.paymentMethod !== filters.paymentMethod) {
      return false;
    }

    return !filters.occurredOn || transaction.occurredOn === filters.occurredOn;
  });
}

export function getBudgetTransactionPaymentMethods(transactions: BudgetTransaction[]): string[] {
  return [...new Set(transactions.map((transaction) => transaction.paymentMethod.trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "en-CH"));
}
