import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const readProjectFile = (filePath: string) =>
  readFileSync(
    path.resolve(
      process.cwd(),
      filePath === "components/budget-app.tsx"
        ? "components/modules/budget/budget-app.tsx"
        : filePath
    ),
    "utf8"
  );

describe("English budget interface", () => {
  it("uses English copy and locale formatting throughout the budget module", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain('Intl.NumberFormat("en-CH"');
    expect(component).toContain('Intl.DateTimeFormat("en-CH"');
    expect(component).toContain(">Current plan</button>");
    expect(component).toContain("<h2>Transactions</h2>");
    expect(component).toContain("<h2>Scan receipt</h2>");
    expect(component).toContain("budget variance");
    expect(component).toContain("<th>Budget balance</th>");
    expect(component).toContain("<td>{money(summary.budgetRemainingRappen)}</td>");
    expect(component).not.toContain("<td>{money(summary.actualBalanceRappen)}</td>");
    expect(component).toContain(
      '<span>Remaining budget</span><strong>{money(dashboard.budgetRemainingRappen)}</strong><small>planned expenses minus paid expenses</small>'
    );
    expect(component).toContain("dashboard.budgetRemainingRappen < 0");
    expect(component).not.toContain("income minus paid expenses");
    expect(component).toContain(
      "Planned transfer this budget month: <strong>{money(account.plannedTransferRappen)}</strong>"
    );

    for (const previousCopy of [
      "Aktueller Plan",
      "Budgetstruktur",
      "Geplante Einnahmen",
      "Monatslohn eintragen",
      "Kosten- und Einnahmenregeln",
      "Jahresziele",
      "Kreditoren",
      "Beleg scannen"
    ]) {
      expect(component).not.toContain(previousCopy);
    }
  });

  it("stores an English description for confirmed receipt transactions", () => {
    const service = readProjectFile("lib/server/modules/budget/service.ts");

    expect(service).toContain("'receipt_ocr', 'Receipt'");
    expect(service).not.toContain("'receipt_ocr', 'Beleg'");
  });

  it("prompts empty budgets for recommended categories and keeps setup collapsed by default", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain("Your budget has no categories.");
    expect(component).toContain("categories.length === 0 ?");
    expect(component).toContain('className="budget-setup-details"');
    expect(component).not.toContain('<details className="budget-setup-details" open');
    expect(component).toContain("All budget amounts start at CHF 0.00");
    expect(component).toContain("<h3>Income categories</h3>");
    expect(component).toContain("<h3>Expense categories</h3>");
    expect(component).toContain("setupIncomePrimaryCategories.map(renderCategoryFamily)");
    expect(component).toContain("setupExpensePrimaryCategories.map(renderCategoryFamily)");
    expect(component).toContain("subcategoriesByParent.get(primaryCategory.id)");
    expect(component).toContain("<strong>Subcategories</strong>");
    expect(component).toContain('<details className="budget-category-family"');
    expect(component).not.toContain('<details className="budget-category-family" open');
    expect(component).toContain("renderPrimaryCategoryEditor(primaryCategory)");
    expect(component).toContain("subcategories.map(renderCategoryEditor)");
  });

  it("shows derived parent budgets instead of editable inputs when subcategories exist", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain(
      "const subcategoryCount = subcategoriesByParent.get(category.id)?.length || 0"
    );
    expect(component).toContain("subcategoryCount > 0 ?");
    expect(component).toContain("const subcategorySummaries = category.subcategories || [];");
    expect(component).toContain("subcategorySummaries.length > 0 ?");
    expect(component).toContain('className="budget-subcategory-details"');
    expect(component).toContain("subcategorySummaries.map((subcategory)");
    expect(component).toContain("Calculated from {subcategoryCount}");
  });

  it("keeps budget mutation saves from replacing the page with the loading state", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain("type BudgetRefreshOptions = { showLoading?: boolean }");
    expect(component).toContain("if (showLoading) setLoading(true);");
    expect(component).toContain("async function refreshAfterMutation()");
    expect(component).toContain("await refresh({ showLoading: false });");
    expect(component).toContain("void refresh();");
    expect(component).not.toContain("await refresh();");
  });

  it("persists the selected annual overview start and displays normalized monthly plans", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain('method: "PATCH"');
    expect(component).toContain('body: JSON.stringify({ start_month: Number(startMonth) })');
    expect(component).toContain('setOverviewStartMonth((current) => current || String(nextYearOverview.startMonth))');
    expect(component).toContain('annualVarianceLabel(category.remainingRappen, category.monthlyBudgetRappen)');
    expect(component).not.toContain("average monthly headroom");
  });

  it("allows existing recurring budget rules to edit their core fields after pressing edit", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain("const [editingRuleId, setEditingRuleId] = useState<number | null>(null)");
    expect(component).toContain("const isEditingRule = editingRuleId === item.id");
    expect(component).toContain('onClick={() => setEditingRuleId(item.id)}>Edit</button>');
    expect(component).toContain('onClick={() => setEditingRuleId(null)}>Cancel</button>');

    for (const fieldName of [
      'name="name"',
      'name="amount"',
      'name="frequency"',
      'name="start_date"',
      'name="end_date"',
      'name="payment_method"',
      'name="category_id"',
      'name="due_day"',
      'name="auto_book"'
    ]) {
      expect(component).toContain(fieldName);
    }

    expect(component).toContain('name: String(form.get("name") || "")');
    expect(component).toContain('amount: Number(form.get("amount"))');
    expect(component).toContain('frequency: String(form.get("frequency") || "monthly")');
    expect(component).toContain('start_date: String(form.get("start_date") || "")');
    expect(component).toContain('end_date: form.get("end_date") ? String(form.get("end_date")) : null');
    expect(component).toContain('payment_method: String(form.get("payment_method") || "")');
  });

  it("paginates recurring rules in groups of ten without a wide rules table", () => {
    const component = readProjectFile("components/budget-app.tsx");
    const styles = readProjectFile("app/globals.css");

    expect(component).toContain("const RULES_PER_PAGE = 10");
    expect(component).toContain("Math.ceil(activeRules.length / RULES_PER_PAGE)");
    expect(component).toContain("activeRules.slice((rulePage - 1) * RULES_PER_PAGE, rulePage * RULES_PER_PAGE)");
    expect(component).toContain('className="budget-rule-list"');
    expect(component).toContain('className="budget-rule-overview"');
    expect(component).toContain('aria-label="Rule pagination"');
    expect(component).toContain("rulePageCount > 1 ?");
    expect(component).not.toContain('className="budget-table budget-rules-table"');
    expect(styles).toContain(".budget-rule-edit-grid");
    expect(styles).toContain("background: var(--card-surface)");
    expect(styles).toContain("box-shadow: var(--card-frame), var(--card-shadow), var(--card-highlight)");
    expect(styles).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
  });

  it("keeps transaction cards compact and within the recurring-rule page height", () => {
    const component = readProjectFile("components/budget-app.tsx");
    const styles = readProjectFile("app/globals.css");

    expect(component).toContain("const TRANSACTIONS_PER_PAGE = RULES_PER_PAGE");
    expect(component).toContain("Math.ceil(filteredTransactions.length / TRANSACTIONS_PER_PAGE)");
    expect(component).toContain("filteredTransactions.slice(");
    expect(component).toContain('aria-label="Transaction filters"');
    expect(component).toContain("<span>Primary category</span>");
    expect(component).toContain("<span>Payment method</span>");
    expect(component).toContain('value={transactionFilters.occurredOn}');
    expect(component).toContain('className="budget-transaction-title"');
    expect(component).toContain("const isEditingTransaction = editingTransactionId === transaction.id");
    expect(component).toContain("aria-expanded={isEditingTransaction}");
    expect(component).toContain('className="budget-transaction-edit"');
    expect(component).toContain('aria-label="Transaction pagination"');
    expect(component).toContain("transactionPageCount > 1 ?");
    expect(styles).toContain(".budget-transaction-title");
    expect(styles).toContain(".budget-transaction-filters");
    expect(styles).toContain("grid-template-columns: minmax(0, 1fr) auto");
    expect(styles).toContain(".budget-rule-pagination, .budget-transaction-pagination");
  });

  it("allows reserve account opening balances to be updated", () => {
    const component = readProjectFile("components/budget-app.tsx");

    expect(component).toContain("async function updateAccountOpeningBalance");
    expect(component).toContain('fetchJson(`/api/budget/accounts/${account.id}`');
    expect(component).toContain('body: JSON.stringify({ initial_amount: Number(form.get("initial_amount")) })');
    expect(component).toContain("Edit opening balance");
    expect(component).toContain('name="initial_amount"');
    expect(component).toContain("defaultValue={inputMoney(account.initialRappen)}");
  });
});
