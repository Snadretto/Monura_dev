"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { EditorDrawer } from "@/components/ui/editor-drawer";
import { WorkspaceTabs } from "@/components/ui/workspace-tabs";

import { requestJson, type ModuleApiClient } from "@/lib/client/api-client";
import {
  filterBudgetTransactions,
  getBudgetTransactionPaymentMethods,
  NO_PAYMENT_METHOD_FILTER,
  type BudgetTransactionFilters
} from "@/lib/client/budget-transaction-filters";
import type {
  BudgetCategory,
  BudgetCategoryFrequency,
  BudgetCategoryKind,
  BudgetAccount,
  BudgetCreditor,
  BudgetDashboard,
  BudgetGoal,
  BudgetItem,
  BudgetPeriod,
  BudgetReceipt,
  BudgetScenario,
  BudgetTransaction,
  BudgetYearOverview,
  UserProfile
} from "@/lib/types";

export type BudgetAppProps = { initialUser: UserProfile; embedded?: boolean; apiClient?: ModuleApiClient };
type EntryKind = "expense" | "income";
const BUDGET_VIEWS = [
  { id: "overview", label: "Overview" },
  { id: "transactions", label: "Transactions" },
  { id: "rules", label: "Recurring rules" },
  { id: "reserves", label: "Reserves" },
  { id: "annual", label: "Annual overview" },
  { id: "settings", label: "Settings" }
] as const;
type BudgetView = typeof BUDGET_VIEWS[number]["id"];
type BudgetRefreshOptions = { showLoading?: boolean };
type BudgetRefreshSelection = {
  month: string;
  year: string;
  overviewStartMonth: string;
  scenario: BudgetScenario;
};

type TransactionForm = {
  date: string;
  amount: string;
  category_id: string;
  merchant: string;
  payment_method: string;
  description: string;
  account_id: string;
  account_entry_type: "credit" | "debit";
};

type ItemForm = {
  name: string;
  category_id: string;
  amount: string;
  frequency: string;
  start_date: string;
  end_date: string;
  payment_method: string;
  due_day: string;
  auto_book: boolean;
  account_id: string;
  account_entry_type: "credit" | "debit";
};

type CategoryForm = {
  name: string;
  parent_id: string;
  kind: BudgetCategoryKind;
  budget_amount: string;
  budget_frequency: BudgetCategoryFrequency;
  sort_order: string;
  active: boolean;
};

type GoalForm = {
  name: string;
  target_amount: string;
  initial_amount: string;
  target_date: string;
  priority: string;
  funding_source: string;
  notes: string;
};

type CreditorForm = {
  name: string;
  creditor_name: string;
  original_amount: string;
  open_amount: string;
  monthly_payment: string;
  is_budgeted: boolean;
  start_date: string;
  notes: string;
};

type AccountForm = {
  name: string;
  initial_amount: string;
  notes: string;
};

const BUDGET_FREQUENCY_OPTIONS = ["monthly", "quarterly", "semiannual", "yearly", "one_time"];
const CATEGORY_BUDGET_FREQUENCY_OPTIONS: BudgetCategoryFrequency[] = ["monthly", "quarterly", "semiannual", "yearly"];
const RULE_PAYMENT_METHOD_OPTIONS = ["Direct debit", "Bank transfer", "Invoice", "Credit card", "Cash", "Twint"];
const OVERVIEW_START_MONTH_OPTIONS = Array.from({ length: 12 }, (_, index) => String(index + 1));
const RULES_PER_PAGE = 10;
const TRANSACTIONS_PER_PAGE = RULES_PER_PAGE;

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localMonth(): string {
  return localToday().slice(0, 7);
}

function localYear(): string {
  return localToday().slice(0, 4);
}

function defaultBudgetPeriodStart(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const previousMonth = new Date(year, monthNumber - 2, 1);
  return `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, "0")}-25`;
}

function money(rappen: number): string {
  return new Intl.NumberFormat("en-CH", { style: "currency", currency: "CHF" }).format(rappen / 100);
}

function dateLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-CH", { month: "long", year: "numeric" }).format(new Date(year, monthNumber - 1, 1));
}

function periodDateLabel(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-CH", { day: "numeric", month: "short", year: "numeric" }).format(new Date(year, month - 1, day));
}

function shortMonthLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-CH", { month: "short" }).format(new Date(year, monthNumber - 1, 1));
}

function monthName(monthNumber: string): string {
  return new Intl.DateTimeFormat("en-CH", { month: "long" }).format(new Date(2026, Number(monthNumber) - 1, 1));
}

function inputMoney(rappen: number | null | undefined): string {
  return rappen == null ? "" : (rappen / 100).toFixed(2);
}

function annualVarianceLabel(remainingRappen: number, monthlyBudgetRappen: number): string {
  if (remainingRappen === 0) return `On plan · ${money(monthlyBudgetRappen)} monthly plan`;
  const amount = Math.abs(remainingRappen);
  return remainingRappen < 0
    ? `${money(amount)} over plan · ${money(monthlyBudgetRappen)} monthly plan`
    : `${money(amount)} under plan · ${money(monthlyBudgetRappen)} monthly plan`;
}

function readNumber(value: FormDataEntryValue | string | null | undefined, fallback = 0): number {
  const text = typeof value === "string" ? value : value?.toString() || "";
  return text.trim() ? Number(text) : fallback;
}

function categoryLabel(category: BudgetCategory, categoryMap: Map<number, BudgetCategory>): string {
  const parent = category.parentId == null ? null : categoryMap.get(category.parentId) || null;
  return parent ? `${parent.name} / ${category.name}` : category.name;
}

function categoryKindLabel(kind: BudgetCategoryKind): string {
  const labels: Record<BudgetCategoryKind, string> = {
    income: "Income",
    expense: "Expense",
    saving: "Savings",
    liability: "Liability"
  };
  return labels[kind];
}

function frequencyLabel(frequency: string): string {
  const labels: Record<string, string> = {
    monthly: "Monthly",
    quarterly: "Quarterly",
    semiannual: "Semi-annually",
    yearly: "Yearly",
    one_time: "One-time"
  };
  return labels[frequency] || frequency;
}

function accountEffectDescription(entryType: "credit" | "debit"): string {
  return entryType === "credit"
    ? "Credit adds this amount to the reserve account."
    : "Debit subtracts this amount from the reserve account.";
}

function paymentMethodLabel(paymentMethod: string): string {
  const labels: Record<string, string> = {
    Debitkarte: "Debit card",
    Kreditkarte: "Credit card",
    Banküberweisung: "Bank transfer",
    Bar: "Cash",
    Rechnung: "Invoice",
    LSV: "Direct debit"
  };
  return labels[paymentMethod] || paymentMethod;
}

function rulePaymentMethodOptions(current?: string | null): string[] {
  const options = [...RULE_PAYMENT_METHOD_OPTIONS];
  const normalized = (current || "").trim();
  return normalized && !options.includes(normalized) ? [normalized, ...options] : options;
}

function initialTransactionForm(): TransactionForm {
  return { date: localToday(), amount: "", category_id: "", merchant: "", payment_method: "Debit card", description: "", account_id: "", account_entry_type: "credit" };
}

function initialItemForm(kind: EntryKind = "expense"): ItemForm {
  return {
    name: "",
    category_id: "",
    amount: "",
    frequency: "monthly",
    start_date: localToday(),
    end_date: "",
    payment_method: kind === "income" ? "Bank transfer" : "Direct debit",
    due_day: "1",
    auto_book: kind === "expense",
    account_id: "",
    account_entry_type: "credit"
  };
}

function initialCategoryForm(): CategoryForm {
  return {
    name: "",
    parent_id: "",
    kind: "expense",
    budget_amount: "",
    budget_frequency: "monthly",
    sort_order: "0",
    active: true
  };
}

function initialGoalForm(): GoalForm {
  return {
    name: "",
    target_amount: "",
    initial_amount: "",
    target_date: "",
    priority: "3",
    funding_source: "",
    notes: ""
  };
}

function initialCreditorForm(): CreditorForm {
  return {
    name: "",
    creditor_name: "",
    original_amount: "",
    open_amount: "",
    monthly_payment: "",
    is_budgeted: false,
    start_date: "",
    notes: ""
  };
}

function initialAccountForm(): AccountForm {
  return { name: "", initial_amount: "", notes: "" };
}

function Empty({ children }: { children: string }) {
  return <p className="budget-empty">{children}</p>;
}

function abortError(): Error {
  const error = new Error("The request was aborted.");
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function BudgetApp({ initialUser, embedded = false, apiClient = requestJson }: BudgetAppProps) {
  const [view, setView] = useState<BudgetView>("overview");
  const [editor, setEditor] = useState<"entry" | "salary" | "receipt" | null>(null);
  const [month, setMonth] = useState(localMonth);
  const [year, setYear] = useState(localYear);
  const [overviewStartMonth, setOverviewStartMonth] = useState("");
  const [scenario, setScenario] = useState<BudgetScenario>("current");
  const [dashboard, setDashboard] = useState<BudgetDashboard | null>(null);
  const [yearOverview, setYearOverview] = useState<BudgetYearOverview | null>(null);
  const [categories, setCategories] = useState<BudgetCategory[]>([]);
  const [items, setItems] = useState<BudgetItem[]>([]);
  const [transactions, setTransactions] = useState<BudgetTransaction[]>([]);
  const [transactionKind, setTransactionKind] = useState<EntryKind>("expense");
  const [transactionForm, setTransactionForm] = useState<TransactionForm>(initialTransactionForm);
  const [ruleKind, setRuleKind] = useState<EntryKind>("expense");
  const [itemForm, setItemForm] = useState<ItemForm>(() => initialItemForm());
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [rulePage, setRulePage] = useState(1);
  const [editingTransactionId, setEditingTransactionId] = useState<number | null>(null);
  const [transactionPage, setTransactionPage] = useState(1);
  const [transactionFilters, setTransactionFilters] = useState<BudgetTransactionFilters>({
    rootCategoryId: "",
    paymentMethod: "",
    occurredOn: ""
  });
  const [categoryForm, setCategoryForm] = useState<CategoryForm>(initialCategoryForm);
  const [goalForm, setGoalForm] = useState<GoalForm>(initialGoalForm);
  const [creditorForm, setCreditorForm] = useState<CreditorForm>(initialCreditorForm);
  const [accountForm, setAccountForm] = useState<AccountForm>(initialAccountForm);
  const [salaryCategoryId, setSalaryCategoryId] = useState("");
  const [salaryAmount, setSalaryAmount] = useState("");
  const [salaryDate, setSalaryDate] = useState(localToday);
  const [salaryStartsMonth, setSalaryStartsMonth] = useState(true);
  const [periodStart, setPeriodStart] = useState(() => defaultBudgetPeriodStart(localMonth()));
  const [goalId, setGoalId] = useState("");
  const [goalAmount, setGoalAmount] = useState("");
  const [creditorId, setCreditorId] = useState("");
  const [creditorAmount, setCreditorAmount] = useState("");
  const [creditorCategoryId, setCreditorCategoryId] = useState("");
  const [receiptText, setReceiptText] = useState("");
  const [receiptFileName, setReceiptFileName] = useState("");
  const [receipt, setReceipt] = useState<BudgetReceipt | null>(null);
  const [receiptCategoryId, setReceiptCategoryId] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("");
  const [receiptDate, setReceiptDate] = useState(localToday());
  const [receiptMerchant, setReceiptMerchant] = useState("");
  const [currentPeriodResolved, setCurrentPeriodResolved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [addingRecommendedCategories, setAddingRecommendedCategories] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const lifecycleControllerRef = useRef<AbortController | null>(null);
  const refreshControllerRef = useRef<AbortController | null>(null);
  const refreshGenerationRef = useRef(0);
  const messageTimeoutRef = useRef<number | null>(null);
  const dashboardRef = useRef<BudgetDashboard | null>(dashboard);
  const refreshSelectionRef = useRef<BudgetRefreshSelection>({
    month,
    year,
    overviewStartMonth,
    scenario
  });

  dashboardRef.current = dashboard;
  refreshSelectionRef.current = { month, year, overviewStartMonth, scenario };

  const categoryMap = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories]
  );
  const rootCategories = useMemo(
    () => categories.filter((category) => category.parentId === null),
    [categories]
  );
  const setupIncomeCategories = useMemo(
    () => categories.filter((category) => category.kind === "income"),
    [categories]
  );
  const setupExpenseCategories = useMemo(
    () => categories.filter((category) => category.kind !== "income"),
    [categories]
  );
  const setupIncomePrimaryCategories = useMemo(
    () => rootCategories.filter((category) => category.kind === "income"),
    [rootCategories]
  );
  const setupExpensePrimaryCategories = useMemo(
    () => rootCategories.filter((category) => category.kind !== "income"),
    [rootCategories]
  );
  const subcategoriesByParent = useMemo(() => {
    const grouped = new Map<number, BudgetCategory[]>();
    for (const category of categories) {
      if (category.parentId === null) continue;
      const siblings = grouped.get(category.parentId) || [];
      siblings.push(category);
      grouped.set(category.parentId, siblings);
    }
    return grouped;
  }, [categories]);
  const selectableCategories = useMemo(
    () => categories.filter((category) => category.active),
    [categories]
  );
  const expenseCategories = useMemo(
    () => selectableCategories.filter((category) => category.kind !== "income"),
    [selectableCategories]
  );
  const incomeCategories = useMemo(
    () => selectableCategories.filter((category) => category.kind === "income"),
    [selectableCategories]
  );
  const transactionCategories = transactionKind === "income" ? incomeCategories : expenseCategories;
  const ruleCategories = ruleKind === "income" ? incomeCategories : expenseCategories;
  const activeRules = useMemo(() => items.filter((item) => item.isActive), [items]);
  const rulePageCount = Math.max(1, Math.ceil(activeRules.length / RULES_PER_PAGE));
  const visibleRules = useMemo(
    () => activeRules.slice((rulePage - 1) * RULES_PER_PAGE, rulePage * RULES_PER_PAGE),
    [activeRules, rulePage]
  );
  const salaryCategory = incomeCategories.find((category) => String(category.id) === salaryCategoryId) || null;
  const recordedSalaryRappen = salaryCategory
    ? transactions
        .filter(
          (transaction) =>
            transaction.categoryId === salaryCategory.id && transaction.status === "paid"
        )
        .reduce((total, transaction) => total + transaction.amountRappen, 0)
    : 0;
  const activeTransactions = useMemo(
    () => transactions.filter((transaction) => transaction.status !== "cancelled"),
    [transactions]
  );
  const transactionPaymentMethods = useMemo(
    () => getBudgetTransactionPaymentMethods(activeTransactions),
    [activeTransactions]
  );
  const hasTransactionsWithoutPaymentMethod = useMemo(
    () => activeTransactions.some((transaction) => !transaction.paymentMethod.trim()),
    [activeTransactions]
  );
  const filteredTransactions = useMemo(
    () => filterBudgetTransactions(activeTransactions, categories, transactionFilters),
    [activeTransactions, categories, transactionFilters]
  );
  const hasActiveTransactionFilters = Boolean(
    transactionFilters.rootCategoryId || transactionFilters.paymentMethod || transactionFilters.occurredOn
  );
  const transactionPageCount = Math.max(1, Math.ceil(filteredTransactions.length / TRANSACTIONS_PER_PAGE));
  const visibleTransactions = useMemo(
    () => filteredTransactions.slice(
      (transactionPage - 1) * TRANSACTIONS_PER_PAGE,
      transactionPage * TRANSACTIONS_PER_PAGE
    ),
    [filteredTransactions, transactionPage]
  );
  const dashboardGoals: BudgetGoal[] = dashboard?.goals || [];
  const dashboardAccounts: BudgetAccount[] = dashboard?.accounts || [];
  const dashboardCreditors: BudgetCreditor[] = dashboard?.creditors || [];

  useEffect(() => {
    const controller = new AbortController();
    lifecycleControllerRef.current = controller;

    return () => {
      controller.abort();
      if (lifecycleControllerRef.current === controller) {
        lifecycleControllerRef.current = null;
      }
      refreshControllerRef.current?.abort();
      refreshControllerRef.current = null;
      refreshGenerationRef.current += 1;
      if (messageTimeoutRef.current !== null) {
        window.clearTimeout(messageTimeoutRef.current);
        messageTimeoutRef.current = null;
      }
    };
  }, []);

  function isLifecycleActive(): boolean {
    const controller = lifecycleControllerRef.current;
    return Boolean(controller && !controller.signal.aborted);
  }

  useEffect(() => {
    setRulePage((current) => Math.min(current, rulePageCount));
  }, [rulePageCount]);

  useEffect(() => {
    setTransactionPage((current) => Math.min(current, transactionPageCount));
  }, [transactionPageCount]);

  function updateTransactionFilter<Key extends keyof BudgetTransactionFilters>(
    key: Key,
    value: BudgetTransactionFilters[Key]
  ): void {
    setTransactionFilters((current) => ({ ...current, [key]: value }));
    setEditingTransactionId(null);
    setTransactionPage(1);
  }

  function clearTransactionFilters(): void {
    setTransactionFilters({ rootCategoryId: "", paymentMethod: "", occurredOn: "" });
    setEditingTransactionId(null);
    setTransactionPage(1);
  }

  async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
    const signal = options.signal ?? lifecycleControllerRef.current?.signal;
    if (!signal || signal.aborted) {
      throw abortError();
    }
    return apiClient<T>(url, { ...options, signal });
  }

  async function downloadExport(format: "json" | "csv"): Promise<void> {
    const signal = lifecycleControllerRef.current?.signal;
    if (!signal || signal.aborted) return;
    try {
      if (!apiClient.download) throw new Error("Select a household before exporting.");
      const blob = await apiClient.download(`/api/budget/export?format=${format}`, { signal });
      if (signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = `monura-budget.${format}`;
        link.click();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) setMessage(error instanceof Error ? error.message : "Export failed.");
    }
  }

  async function refresh(options: BudgetRefreshOptions = {}): Promise<void> {
    const lifecycleController = lifecycleControllerRef.current;
    if (!lifecycleController || lifecycleController.signal.aborted) return;

    const showLoading = options.showLoading ?? true;
    const selection = { ...refreshSelectionRef.current };
    const generation = refreshGenerationRef.current + 1;
    refreshGenerationRef.current = generation;
    refreshControllerRef.current?.abort();
    const controller = new AbortController();
    refreshControllerRef.current = controller;
    const ownsRefreshSlot = () =>
      !lifecycleController.signal.aborted &&
      lifecycleControllerRef.current === lifecycleController &&
      refreshControllerRef.current === controller &&
      refreshGenerationRef.current === generation;
    const isCurrentRefresh = () =>
      !controller.signal.aborted && ownsRefreshSlot();

    if (showLoading) setLoading(true);
    if (showLoading) setLoadError(null);
    try {
      if (!currentPeriodResolved) {
        const { period } = await fetchJson<{ period: BudgetPeriod }>(
          `/api/budget/period?date=${localToday()}`,
          { signal: controller.signal }
        );
        if (!isCurrentRefresh()) return;

        setMonth(period.month);
        setYear(period.month.slice(0, 4));
        setPeriodStart(period.startDate);
        setSalaryDate(period.startDate);
        setCurrentPeriodResolved(true);
        return;
      }

      const overviewYear = /^\d{4}$/.test(selection.year) ? selection.year : localYear();
      const startMonthQuery = selection.overviewStartMonth
        ? `&startMonth=${selection.overviewStartMonth}`
        : "";
      const [nextDashboard, nextYearOverview, categoryPayload, itemPayload, transactionPayload] = await Promise.all([
        fetchJson<BudgetDashboard>(
          `/api/budget/dashboard?month=${selection.month}&scenario=${selection.scenario}`,
          { signal: controller.signal }
        ),
        fetchJson<BudgetYearOverview>(
          `/api/budget/yearly?year=${overviewYear}&scenario=${selection.scenario}${startMonthQuery}`,
          { signal: controller.signal }
        ),
        fetchJson<{ categories: BudgetCategory[] }>("/api/budget/categories", {
          signal: controller.signal
        }),
        fetchJson<{ items: BudgetItem[] }>("/api/budget/items", {
          signal: controller.signal
        }),
        fetchJson<{ transactions: BudgetTransaction[] }>(
          `/api/budget/transactions?month=${selection.month}`,
          { signal: controller.signal }
        )
      ]);
      if (!isCurrentRefresh()) return;

      dashboardRef.current = nextDashboard;
      setDashboard(nextDashboard);
      setYearOverview(nextYearOverview);
      setOverviewStartMonth((current) => current || String(nextYearOverview.startMonth));
      setCategories(categoryPayload.categories);
      setItems(itemPayload.items);
      setTransactions(transactionPayload.transactions);
      setSalaryAmount((current) => current || (nextDashboard.safeIncomeRappen > 0 ? inputMoney(nextDashboard.safeIncomeRappen) : ""));
      setPeriodStart(nextDashboard.periodStart);
      setSalaryDate(nextDashboard.periodStart);
      setLoadError(null);
    } catch (error) {
      if (isAbortError(error) || !isCurrentRefresh()) return;
      const nextMessage = error instanceof Error ? error.message : "Could not load the budget.";
      if (dashboardRef.current === null) {
        setLoadError(nextMessage);
      } else {
        setMessage(nextMessage);
      }
    } finally {
      if (ownsRefreshSlot()) {
        controller.abort();
        refreshControllerRef.current = null;
        setLoading(false);
      }
    }
  }

  async function refreshAfterMutation(): Promise<void> {
    await refresh({ showLoading: false });
  }

  async function saveOverviewStartMonth(startMonth: string): Promise<void> {
    const previousStartMonth = overviewStartMonth;
    setOverviewStartMonth(startMonth);
    try {
      const payload = await fetchJson<{ startMonth: number }>("/api/budget/yearly", {
        method: "PATCH",
        body: JSON.stringify({ start_month: Number(startMonth) })
      });
      if (!isLifecycleActive()) return;
      setOverviewStartMonth(String(payload.startMonth));
      setMessage("Overview start month saved.");
    } catch (error) {
      if (!isLifecycleActive() || isAbortError(error)) return;
      setOverviewStartMonth(previousStartMonth);
      setMessage(error instanceof Error ? error.message : "Could not save the overview start month.");
    }
  }

  useEffect(() => {
    void refresh();
  }, [currentPeriodResolved, month, scenario, year, overviewStartMonth]);

  useEffect(() => {
    const defaultStart = defaultBudgetPeriodStart(month);
    setPeriodStart(defaultStart);
    setSalaryDate(defaultStart);
  }, [month]);

  useEffect(() => {
    if (!incomeCategories.some((category) => String(category.id) === salaryCategoryId)) {
      setSalaryCategoryId(String(incomeCategories[0]?.id || ""));
    }
  }, [incomeCategories, salaryCategoryId]);

  useEffect(() => {
    if (!expenseCategories.some((category) => String(category.id) === receiptCategoryId)) {
      setReceiptCategoryId(String(expenseCategories[0]?.id || ""));
    }
  }, [expenseCategories, receiptCategoryId]);

  useEffect(() => {
    if (!expenseCategories.some((category) => String(category.id) === creditorCategoryId)) {
      setCreditorCategoryId(String(expenseCategories[0]?.id || ""));
    }
  }, [expenseCategories, creditorCategoryId]);

  useEffect(() => {
    if (!dashboardGoals.some((goal) => String(goal.id) === goalId)) {
      setGoalId(String(dashboardGoals[0]?.id || ""));
    }
  }, [dashboardGoals, goalId]);

  useEffect(() => {
    if (!dashboardCreditors.some((creditor) => String(creditor.id) === creditorId)) {
      setCreditorId(String(dashboardCreditors[0]?.id || ""));
    }
  }, [dashboardCreditors, creditorId]);

  function notify(text: string) {
    if (!isLifecycleActive()) return;
    setMessage(text);
    if (messageTimeoutRef.current !== null) {
      window.clearTimeout(messageTimeoutRef.current);
    }
    messageTimeoutRef.current = window.setTimeout(() => {
      if (!isLifecycleActive()) return;
      setMessage((current) => (current === text ? null : current));
      messageTimeoutRef.current = null;
    }, 3_400);
  }

  function categoryPayloadFromFormData(formData: FormData) {
    const budgetAmount = formData.get("budget_amount") ?? formData.get("monthly_budget");
    const budgetFrequency = formData.get("budget_frequency")?.toString() || "monthly";
    return {
      name: formData.get("name")?.toString() || "",
      parent_id: formData.get("parent_id")?.toString() ? Number(formData.get("parent_id")) : null,
      kind: (formData.get("kind")?.toString() || "expense") as BudgetCategoryKind,
      ...(budgetAmount === null
        ? {}
        : { budget_amount: readNumber(budgetAmount), budget_frequency: budgetFrequency }),
      active: formData.get("active") === "on",
      sort_order: readNumber(formData.get("sort_order"))
    };
  }

  async function saveTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/transactions", { method: "POST", body: JSON.stringify({ ...transactionForm, amount: Number(transactionForm.amount), category_id: Number(transactionForm.category_id), account_id: transactionForm.account_id ? Number(transactionForm.account_id) : null, account_entry_type: transactionForm.account_id ? transactionForm.account_entry_type : null, source: "manual", status: "paid", is_budget_relevant: true, is_tax_relevant: false, notes: "" }) });
      setTransactionForm(initialTransactionForm());
      await refreshAfterMutation();
      setEditor(null);
      notify(transactionKind === "income" ? "Income recorded." : "Expense recorded.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The transaction could not be saved.");
    }
  }

  async function saveSalary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!salaryCategory) {
      notify("Create at least one active income category first.");
      return;
    }
    try {
      if (salaryStartsMonth) {
        await fetchJson(`/api/budget/period?month=${month}`, {
          method: "PATCH",
          body: JSON.stringify({ start_date: salaryDate })
        });
      }
      await fetchJson("/api/budget/transactions", {
        method: "POST",
        body: JSON.stringify({
          date: salaryDate,
          amount: Number(salaryAmount),
          category_id: salaryCategory.id,
          merchant: "Employer",
          payment_method: "Bank transfer",
          source: "manual",
          description: "Monthly salary",
          notes: "",
          status: "paid",
          is_budget_relevant: true,
          is_tax_relevant: true
        })
      });
      await refreshAfterMutation();
      setEditor(null);
      notify("Salary recorded as received income.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The salary could not be saved.");
    }
  }

  async function savePeriodStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/period?month=${month}`, {
        method: "PATCH",
        body: JSON.stringify({ start_date: periodStart })
      });
      await refreshAfterMutation();
      notify("Budget month start updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The budget month could not be updated.");
    }
  }

  async function markPaid(transaction: BudgetTransaction) {
    try {
      await fetchJson(`/api/budget/transactions/${transaction.id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) });
      await refreshAfterMutation();
      notify(transaction.categoryKind === "income" ? "Income marked as received." : "Expense marked as paid.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The status could not be updated.");
    }
  }

  async function saveTransactionCategory(transactionId: number, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await fetchJson(`/api/budget/transactions/${transactionId}`, {
        method: "PATCH",
        body: JSON.stringify({ category_id: Number(form.get("category_id")) })
      });
      setEditingTransactionId(null);
      await refreshAfterMutation();
      notify("Transaction category updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The transaction category could not be updated.");
    }
  }

  async function removeTransaction(transaction: BudgetTransaction) {
    const isRecurring = transaction.source === "recurring";
    const confirmed = window.confirm(
      isRecurring
        ? "Remove this transaction only from the displayed budget month? The rule will remain active for future months."
        : "Permanently remove this transaction?"
    );
    if (!confirmed) return;

    try {
      if (isRecurring) {
        await fetchJson(`/api/budget/transactions/${transaction.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "cancelled" })
        });
      } else {
        await fetchJson(`/api/budget/transactions/${transaction.id}`, {
          method: "DELETE"
        });
      }
      await refreshAfterMutation();
      notify("Transaction removed.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The transaction could not be removed.");
    }
  }

  async function saveBudgetItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/items", {
        method: "POST",
        body: JSON.stringify({
          ...itemForm,
          amount: Number(itemForm.amount),
          category_id: Number(itemForm.category_id),
          account_id: itemForm.account_id ? Number(itemForm.account_id) : null,
          account_entry_type: itemForm.account_id ? itemForm.account_entry_type : null,
          due_day: Number(itemForm.due_day),
          end_date: itemForm.end_date || null,
          due_month: null,
          is_active: true,
          notes: ""
        })
      });
      setItemForm(initialItemForm(ruleKind));
      await refreshAfterMutation();
      notify(ruleKind === "income" ? "Income rule created." : "Expense rule created.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The rule could not be saved.");
    }
  }

  async function updateBudgetItemRule(itemId: number, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await fetchJson(`/api/budget/items/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: String(form.get("name") || ""),
          category_id: Number(form.get("category_id")),
          amount: Number(form.get("amount")),
          frequency: String(form.get("frequency") || "monthly"),
          due_day: Number(form.get("due_day")),
          start_date: String(form.get("start_date") || ""),
          end_date: form.get("end_date") ? String(form.get("end_date")) : null,
          payment_method: String(form.get("payment_method") || ""),
          auto_book: form.get("auto_book") === "on",
          account_id: form.get("account_id") ? Number(form.get("account_id")) : null,
          account_entry_type: form.get("account_id") ? String(form.get("account_entry_type")) : null
        })
      });
      await refreshAfterMutation();
      if (!isLifecycleActive()) return;
      setEditingRuleId(null);
      notify("Rule updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The rule could not be updated.");
    }
  }

  async function removeBudgetItem(item: BudgetItem) {
    const confirmed = window.confirm("Permanently remove this rule?");
    if (!confirmed) return;
    try {
      await fetchJson(`/api/budget/items/${item.id}`, { method: "DELETE" });
      await refreshAfterMutation();
      notify("Rule removed.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The rule could not be removed.");
    }
  }

  function chooseTransactionKind(kind: EntryKind) {
    setTransactionKind(kind);
    setTransactionForm((form) => ({ ...form, category_id: "" }));
  }

  function chooseRuleKind(kind: EntryKind) {
    setRuleKind(kind);
    setItemForm(initialItemForm(kind));
  }

  async function saveBudgetAmount(categoryId: number, amount: string) {
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 0) {
      notify("Enter a valid budget amount.");
      return;
    }
    try {
      await fetchJson(`/api/budget/categories/${categoryId}`, { method: "PATCH", body: JSON.stringify(scenario === "current" ? { budget_amount: value, budget_frequency: "monthly" } : { target_budget_amount: value, target_budget_frequency: "monthly" }) });
      await refreshAfterMutation();
      notify("Budget updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The budget could not be updated.");
    }
  }

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/categories", {
        method: "POST",
        body: JSON.stringify({
          name: categoryForm.name,
          parent_id: categoryForm.parent_id ? Number(categoryForm.parent_id) : null,
          kind: categoryForm.kind,
          budget_amount: readNumber(categoryForm.budget_amount),
          budget_frequency: categoryForm.budget_frequency,
          active: categoryForm.active,
          sort_order: readNumber(categoryForm.sort_order)
        })
      });
      setCategoryForm(initialCategoryForm());
      await refreshAfterMutation();
      notify("Category created.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The category could not be created.");
    }
  }

  async function addRecommendedCategories(askForConfirmation = true) {
    if (
      askForConfirmation &&
      !window.confirm(
        "Add Monura's 68 recommended categories? Existing matching categories will be kept. New subcategories start at CHF 0.00, and parent budgets are calculated from their subcategories."
      )
    ) {
      return;
    }

    setAddingRecommendedCategories(true);
    try {
      const result = await fetchJson<{ createdCount: number; skippedCount: number }>(
        "/api/budget/categories/recommended",
        { method: "POST" }
      );
      await refreshAfterMutation();
      notify(
        result.createdCount > 0
          ? `${result.createdCount} recommended categories added${result.skippedCount > 0 ? `; ${result.skippedCount} existing categories kept` : ""}.`
          : "All recommended categories are already available."
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "The recommended categories could not be added.");
    } finally {
      if (isLifecycleActive()) setAddingRecommendedCategories(false);
    }
  }

  async function updateCategory(categoryId: number, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/categories/${categoryId}`, {
        method: "PATCH",
        body: JSON.stringify(categoryPayloadFromFormData(new FormData(event.currentTarget)))
      });
      await refreshAfterMutation();
      notify("Category saved.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The category could not be saved.");
    }
  }

  async function removeCategory(category: BudgetCategory) {
    const confirmed = window.confirm(`Remove category "${category.name}"?`);
    if (!confirmed) return;
    try {
      await fetchJson(`/api/budget/categories/${category.id}`, { method: "DELETE" });
      await refreshAfterMutation();
      notify("Category removed.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The category could not be removed.");
    }
  }

  async function createGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/goals", {
        method: "POST",
        body: JSON.stringify({
          ...goalForm,
          target_amount: Number(goalForm.target_amount),
          initial_amount: readNumber(goalForm.initial_amount),
          target_date: goalForm.target_date || null,
          priority: Number(goalForm.priority),
          status: "active"
        })
      });
      setGoalForm(initialGoalForm());
      await refreshAfterMutation();
      notify("Goal created.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The goal could not be created.");
    }
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/accounts", {
        method: "POST",
        body: JSON.stringify({
          name: accountForm.name,
          initial_amount: readNumber(accountForm.initial_amount),
          notes: accountForm.notes
        })
      });
      setAccountForm(initialAccountForm());
      await refreshAfterMutation();
      notify("Reserve account created.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The reserve account could not be created.");
    }
  }

  async function updateAccountOpeningBalance(account: BudgetAccount, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await fetchJson(`/api/budget/accounts/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ initial_amount: Number(form.get("initial_amount")) })
      });
      await refreshAfterMutation();
      notify("Opening balance updated.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The opening balance could not be updated.");
    }
  }

  async function addGoalContribution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/goals/${goalId}/contributions`, { method: "POST", body: JSON.stringify({ amount: Number(goalAmount), date: localToday(), notes: "Manual contribution" }) });
      setGoalAmount("");
      await refreshAfterMutation();
      notify("Goal contribution recorded.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The goal could not be updated.");
    }
  }

  async function addCreditorPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/creditors/${creditorId}/payments`, {
        method: "POST",
        body: JSON.stringify({
          amount: Number(creditorAmount),
          date: localToday(),
          category_id: Number(creditorCategoryId),
          notes: "Manual repayment"
        })
      });
      setCreditorAmount("");
      await refreshAfterMutation();
      notify("Repayment recorded.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The repayment could not be saved.");
    }
  }

  async function createCreditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const originalAmount = Number(creditorForm.original_amount);
    const openAmount = creditorForm.open_amount.trim() ? Number(creditorForm.open_amount) : originalAmount;
    const status = openAmount === 0 ? "settled" : openAmount < originalAmount ? "partial" : "open";
    try {
      await fetchJson("/api/budget/creditors", {
        method: "POST",
        body: JSON.stringify({
          name: creditorForm.name,
          creditor_name: creditorForm.creditor_name,
          original_amount: originalAmount,
          open_amount: openAmount,
          monthly_payment: creditorForm.monthly_payment.trim() ? Number(creditorForm.monthly_payment) : null,
          is_budgeted: creditorForm.is_budgeted,
          start_date: creditorForm.start_date || null,
          status,
          notes: creditorForm.notes
        })
      });
      setCreditorForm(initialCreditorForm());
      await refreshAfterMutation();
      notify("Creditor created.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The creditor could not be created.");
    }
  }

  async function readReceiptFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setReceiptFileName(file.name);
    if (!file.type.startsWith("text/") && !file.name.toLowerCase().endsWith(".txt")) {
      notify("The local OCR adapter currently expects recognized text. Paste the OCR text from the photo or PDF below.");
      return;
    }
    const text = await file.text();
    if (isLifecycleActive()) setReceiptText(text);
  }

  async function createReceiptDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const payload = await fetchJson<{ receipt: BudgetReceipt }>("/api/budget/receipts/draft", { method: "POST", body: JSON.stringify({ raw_text: receiptText, file_name: receiptFileName }) });
      setReceipt(payload.receipt);
      setReceiptAmount(inputMoney(payload.receipt.totalRappen));
      setReceiptDate(payload.receipt.receiptDate || localToday());
      setReceiptMerchant(payload.receipt.merchant);
      setReceiptCategoryId(String(payload.receipt.lines.find((line) => line.suggestedCategoryId)?.suggestedCategoryId || expenseCategories[0]?.id || ""));
      notify("Receipt draft created. Review it before saving.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The receipt could not be analysed.");
    }
  }

  async function confirmReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!receipt) return;
    try {
      await fetchJson(`/api/budget/receipts/${receipt.id}/confirm`, { method: "POST", body: JSON.stringify({ date: receiptDate, amount: Number(receiptAmount), category_id: Number(receiptCategoryId), merchant: receiptMerchant, payment_method: "Debit card", notes: "From confirmed receipt" }) });
      setReceipt(null);
      setReceiptText("");
      setReceiptFileName("");
      await refreshAfterMutation();
      setEditor(null);
      notify("Receipt saved as an expense.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The receipt could not be confirmed.");
    }
  }

  function renderCategoryEditor(category: BudgetCategory) {
    const parentOptions = rootCategories.filter(
      (candidate) => candidate.id !== category.id && candidate.kind === category.kind
    );
    return (
      <form
        className="budget-category-editor"
        key={`${category.id}:${category.updatedAt}`}
        onSubmit={(event) => void updateCategory(category.id, event)}
      >
        <div className="budget-category-editor-head">
          <strong>{category.parentId == null ? "Primary category" : "Subcategory"}</strong>
          <span>{category.parentId == null ? "Appears directly in the budget overview" : categoryLabel(category, categoryMap)}</span>
        </div>
        <label>
          <span>Name</span>
          <input name="name" required defaultValue={category.name} />
        </label>
        <label>
          <span>Type</span>
          <select name="kind" defaultValue={category.kind}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
            <option value="saving">Savings</option>
            <option value="liability">Liability</option>
          </select>
        </label>
        <label>
          <span>Parent category</span>
          <select name="parent_id" defaultValue={category.parentId == null ? "" : String(category.parentId)}>
            <option value="">None</option>
            {parentOptions.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Current budget amount CHF</span>
          <input name="budget_amount" type="number" min="0" step="0.01" defaultValue={inputMoney(category.budgetAmountRappen)} />
        </label>
        <label>
          <span>Billing period</span>
          <select name="budget_frequency" defaultValue={category.budgetFrequency}>
            {CATEGORY_BUDGET_FREQUENCY_OPTIONS.map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}
          </select>
          <small>Monthly plan: {money(category.monthlyBudgetRappen)}</small>
        </label>
        <label>
          <span>Sort order</span>
          <input name="sort_order" type="number" min="0" step="1" defaultValue={String(category.sortOrder)} />
        </label>
        <label className="budget-checkbox">
          <input name="active" type="checkbox" defaultChecked={category.active} />
          <span>Active</span>
        </label>
        <div className="budget-inline-actions">
          <button className="action-chip" type="submit">Save</button>
          <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeCategory(category)}>
            Remove
          </button>
        </div>
      </form>
    );
  }

  function renderPrimaryCategoryEditor(category: BudgetCategory) {
    const parentOptions = rootCategories.filter(
      (candidate) => candidate.id !== category.id && candidate.kind === category.kind
    );
    const subcategoryCount = subcategoriesByParent.get(category.id)?.length || 0;
    return (
      <form
        className="budget-primary-category-editor"
        key={`${category.id}:${category.updatedAt}`}
        onSubmit={(event) => void updateCategory(category.id, event)}
      >
        <label className="budget-primary-name">
          <span>Name</span>
          <input name="name" required defaultValue={category.name} />
        </label>
        <label>
          <span>Type</span>
          <select name="kind" defaultValue={category.kind}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
            <option value="saving">Savings</option>
            <option value="liability">Liability</option>
          </select>
        </label>
        <label>
          <span>Parent category</span>
          <select name="parent_id" defaultValue="">
            <option value="">None</option>
            {parentOptions.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
        {subcategoryCount > 0 ? (
          <div className="budget-derived-field">
            <span>Monthly budget CHF</span>
            <strong>{money(category.monthlyBudgetRappen)}</strong>
            <small>Calculated from {subcategoryCount} {subcategoryCount === 1 ? "subcategory" : "subcategories"}</small>
          </div>
        ) : (
          <>
            <label>
              <span>Budget amount CHF</span>
              <input name="budget_amount" type="number" min="0" step="0.01" defaultValue={inputMoney(category.budgetAmountRappen)} />
            </label>
            <label>
              <span>Billing period</span>
              <select name="budget_frequency" defaultValue={category.budgetFrequency}>
                {CATEGORY_BUDGET_FREQUENCY_OPTIONS.map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}
              </select>
              <small>Monthly plan: {money(category.monthlyBudgetRappen)}</small>
            </label>
          </>
        )}
        <label className="budget-primary-sort">
          <span>Order</span>
          <input name="sort_order" type="number" min="0" step="1" defaultValue={String(category.sortOrder)} />
        </label>
        <label className="budget-checkbox budget-primary-active">
          <input name="active" type="checkbox" defaultChecked={category.active} />
          <span>Active</span>
        </label>
        <div className="budget-inline-actions budget-primary-actions">
          <button className="action-chip" type="submit">Save</button>
          <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeCategory(category)}>
            Remove
          </button>
        </div>
      </form>
    );
  }

  function renderCategoryFamily(primaryCategory: BudgetCategory) {
    const subcategories = subcategoriesByParent.get(primaryCategory.id) || [];
    return (
      <details className="budget-category-family" key={primaryCategory.id}>
        <summary className="budget-category-family-heading">
          <div>
            <span>Primary category</span>
            <h4>{primaryCategory.name}</h4>
          </div>
          <span className="budget-category-family-meta">
            <span className="budget-category-kind">{categoryKindLabel(primaryCategory.kind)}</span>
            <span className="panel-badge">
              {subcategories.length} {subcategories.length === 1 ? "subcategory" : "subcategories"}
            </span>
            <span className="budget-category-family-chevron" aria-hidden="true">⌄</span>
          </span>
        </summary>
        <div className="budget-category-family-content">
          <div className="budget-category-primary-editor">
            {renderPrimaryCategoryEditor(primaryCategory)}
          </div>
          <div className="budget-category-children">
            <div className="budget-category-children-heading">
              <strong>Subcategories</strong>
              <span>Assigned to {primaryCategory.name}</span>
            </div>
            {subcategories.length ? (
              <div className="budget-category-manager">
                {subcategories.map(renderCategoryEditor)}
              </div>
            ) : (
              <p className="budget-category-group-empty">No subcategories assigned yet.</p>
            )}
          </div>
        </div>
      </details>
    );
  }

  function changeMonth(delta: number) {
    const [selectedYear, selectedMonth] = month.split("-").map(Number);
    const date = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    const nextYear = date.getFullYear();
    if (nextYear < 1900 || nextYear > 9999) return;
    setCurrentPeriodResolved(true);
    setMonth(String(nextYear) + "-" + String(date.getMonth() + 1).padStart(2, "0"));
  }

  return (
    <section
      className={`budget-shell${embedded ? " budget-embedded" : ""}`}
      data-module="budget"
    >
      {embedded ? (
        <header className="module-header-card budget-module-header">
          <div>
            <p className="eyebrow">Budget module</p>
            <h1>Budget</h1>
            <p className="budget-panel-copy">Plan fixed costs, record monthly spending, and keep reserves visible.</p>
          </div>
          <div className="budget-topbar-actions">
            <button className="button button-primary" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); chooseTransactionKind("expense"); setEditor("entry"); }}>Add transaction</button>
            <button className="button button-outline" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); setEditor("salary"); }}>Record salary</button>
            <button className="button button-outline" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); setEditor("receipt"); }}>Import receipt</button>
          </div>
        </header>
      ) : (
        <header className="budget-topbar">
        <div>
          <p className="eyebrow">Monura</p>
          <h1>Budget</h1>
          <p className="budget-subtitle">Personal finance cockpit · {initialUser.displayName || initialUser.username}</p>
        </div>
        <div className="budget-topbar-actions">
          <a className="button button-outline" href="/">Home</a>
          <button className="button button-primary" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); chooseTransactionKind("expense"); setEditor("entry"); }}>Add transaction</button>
            <button className="button button-outline" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); setEditor("salary"); }}>Record salary</button>
            <button className="button button-outline" type="button" disabled={loading || !dashboard} onClick={() => { setMessage(null); setEditor("receipt"); }}>Import receipt</button>
          <a className="button button-secondary" href="/auth/logout">Sign out</a>
        </div>
        </header>
      )}

      <section className="budget-controls" aria-label="Budget selection">
        <div className="budget-period-picker">
          <button className="icon-button" type="button" aria-label="Previous budget month" disabled={!month || loading} onClick={() => changeMonth(-1)}>‹</button>
          <label><span>Budget month (ending month)</span><input type="month" required value={month} onChange={(event) => {
            if (!event.target.value) return;
            setCurrentPeriodResolved(true); setMonth(event.target.value);
          }} /></label>
          <button className="icon-button" type="button" aria-label="Next budget month" disabled={!month || loading} onClick={() => changeMonth(1)}>›</button>
        </div>
        <p className="budget-period-caption">{dashboard ? periodDateLabel(dashboard.periodStart) + " – " + periodDateLabel(dashboard.periodEnd) : "Loading period…"}</p>
        <div className="budget-scenario-toggle" role="group" aria-label="Budget scenario">
          <button className={scenario === "current" ? "is-active" : ""} aria-pressed={scenario === "current"} type="button" onClick={() => setScenario("current")}>Current plan</button>
          <button className={scenario === "target" ? "is-active" : ""} aria-pressed={scenario === "target"} type="button" onClick={() => setScenario("target")}>Target plan</button>
        </div>
      </section>
      <WorkspaceTabs id="budget" label="Budget sections" tabs={BUDGET_VIEWS} value={view} onChange={setView} />
<div className="budget-year-controls" hidden={view !== "annual"}>
        <label>
          <span>Overview year</span>
          <input
            type="number"
            min="1900"
            max="9999"
            step="1"
            value={year}
            onChange={(event) => setYear(event.target.value)}
          />
        </label>
        <label>
          <span>Overview starts</span>
          <select value={overviewStartMonth || "1"} disabled={!overviewStartMonth} onChange={(event) => void saveOverviewStartMonth(event.target.value)}>
            {OVERVIEW_START_MONTH_OPTIONS.map((monthNumber) => (
              <option key={monthNumber} value={monthNumber}>{monthName(monthNumber)}</option>
            ))}
          </select>
        </label>
</div>

      {loading ? (
        <section className="budget-panel"><p>Loading budget …</p></section>
      ) : loadError || !dashboard ? (
        <section className="budget-panel" role="alert">
          <h2>Could not load Budget.</h2>
          <p>{loadError || "The Budget dashboard is unavailable."}</p>
          <button className="button button-secondary" type="button" onClick={() => void refresh()}>
            Retry Budget
          </button>
        </section>
      ) : <>
        {categories.length === 0 && view === "overview" ? (
          <section className="budget-onboarding" aria-label="Budget setup">
            <div><h2>Your budget has no categories.</h2><p>Start with recommended categories or create your own. All budget amounts start at CHF 0.00.</p></div>
            <div className="hero-actions"><button className="button button-secondary" type="button" disabled={addingRecommendedCategories} onClick={() => void addRecommendedCategories(false)}>{addingRecommendedCategories ? "Adding …" : "Set up my budget"}</button><button className="button button-outline" type="button" onClick={() => setView("settings")}>Create my own categories</button></div>
          </section>
        ) : null}
        <div id="budget-panel-overview" role="tabpanel" aria-labelledby="budget-tab-overview" tabIndex={0} hidden={view !== "overview"} className="budget-view-panel">
        <section className="budget-summary-grid" aria-label="Budget summary">
          <article className={`budget-stat budget-stat-primary ${dashboard.budgetRemainingRappen < 0 ? "is-danger" : "is-calm"}`}><span>Remaining budget</span><strong>{money(dashboard.budgetRemainingRappen)}</strong><small>planned expenses minus paid expenses</small></article>
          <article className="budget-stat"><span>Planned income</span><strong>{money(dashboard.plannedRevenueRappen || dashboard.safeIncomeRappen)}</strong><small>including automatic income rules</small></article>
          <article className="budget-stat is-income"><span>Income received</span><strong>{money(dashboard.actualRevenueRappen)}</strong><small>recorded manually or automatically</small></article>
          <article className="budget-stat"><span>Planned expenses</span><strong>{money(dashboard.plannedBudgetRappen)}</strong><small>{scenario === "current" ? "current plan" : "long-term target plan"}</small></article>
          <article className="budget-stat"><span>Expenses paid</span><strong>{money(dashboard.spentRappen)}</strong><small>{dashboard.budgetProgressPercent.toFixed(1)}% of the expense budget</small></article>
        </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Budget vs. actual</p><h2>Root categories</h2><p className="budget-panel-copy">Root categories stay visible by default. Open a category to review its subcategory performance.</p></div><span className="panel-badge">{money(dashboard.budgetRemainingRappen)} remaining</span></div>
            <div className="budget-category-list">
              {dashboard.categories.length ? dashboard.categories.map((category) => {
                const subcategorySummaries = category.subcategories || [];
                return (
                  <article className="budget-category-card" data-tone={category.tone} key={category.categoryId}>
                    <div className="budget-category-heading"><strong>{category.categoryName}</strong><span>{money(category.actualRappen)} of {money(category.budgetRappen)}</span></div>
                    <div className="budget-progress"><span style={{ width: `${Math.min(category.progressPercent, 100)}%` }}></span></div>
                    <div className="budget-category-meta"><span>{category.progressPercent.toFixed(1)}% used</span><span>{money(category.remainingRappen)} remaining</span><span>{money(category.plannedRappen)} fixed costs planned</span></div>
                    {subcategorySummaries.length > 0 ? (
                      <details className="budget-subcategory-details">
                        <summary>
                          <span>Subcategories</span>
                          <span>{subcategorySummaries.length}</span>
                        </summary>
                        <div className="budget-subcategory-list">
                          {subcategorySummaries.map((subcategory) => (
                            <article className="budget-subcategory-row" data-tone={subcategory.tone} key={subcategory.categoryId}>
                              <div className="budget-subcategory-heading">
                                <strong>{subcategory.categoryName}</strong>
                                <span>{money(subcategory.actualRappen)} of {money(subcategory.budgetRappen)}</span>
                              </div>
                              <div className="budget-progress"><span style={{ width: `${Math.min(subcategory.progressPercent, 100)}%` }}></span></div>
                              <div className="budget-category-meta"><span>{subcategory.progressPercent.toFixed(1)}% used</span><span>{money(subcategory.remainingRappen)} remaining</span><span>{money(subcategory.plannedRappen)} fixed costs planned</span></div>
                            </article>
                          ))}
                        </div>
                      </details>
                    ) : (
                      <form className="budget-inline-form" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("budget")?.toString() || ""; void saveBudgetAmount(category.categoryId, value); }}>
                        <label>Budget <input name="budget" type="number" min="0" step="0.01" defaultValue={inputMoney(category.budgetRappen)} /></label><button className="action-chip" type="submit">Save</button>
                      </form>
                    )}
                  </article>
                );
              }) : <Empty>Create at least one budgeted root category to see monthly values here.</Empty>}
            </div>
          </section>

        </div>

        <div id="budget-panel-transactions" role="tabpanel" aria-labelledby="budget-tab-transactions" tabIndex={0} hidden={view !== "transactions"} className="budget-view-panel">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Month</p><h2>Transactions</h2><p className="budget-panel-copy">Filter bookings or reassign them to another compatible budget category.</p></div><span className="panel-badge">{filteredTransactions.length}{hasActiveTransactionFilters ? ` of ${activeTransactions.length}` : ""}</span></div>
            <div className="budget-transaction-filters" role="search" aria-label="Transaction filters">
              <label>
                <span>Primary category</span>
                <select
                  value={transactionFilters.rootCategoryId}
                  onChange={(event) => updateTransactionFilter("rootCategoryId", event.target.value)}
                >
                  <option value="">All primary categories</option>
                  {rootCategories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Payment method</span>
                <select
                  value={transactionFilters.paymentMethod}
                  onChange={(event) => updateTransactionFilter("paymentMethod", event.target.value)}
                >
                  <option value="">All payment methods</option>
                  {transactionPaymentMethods.map((paymentMethod) => (
                    <option key={paymentMethod} value={paymentMethod}>{paymentMethodLabel(paymentMethod)}</option>
                  ))}
                  {hasTransactionsWithoutPaymentMethod ? <option value={NO_PAYMENT_METHOD_FILTER}>No payment method</option> : null}
                </select>
              </label>
              <label>
                <span>Date</span>
                <input
                  type="date"
                  min={dashboard.periodStart}
                  max={dashboard.periodEnd}
                  value={transactionFilters.occurredOn}
                  onChange={(event) => updateTransactionFilter("occurredOn", event.target.value)}
                />
              </label>
              <button className="action-chip" type="button" disabled={!hasActiveTransactionFilters} onClick={clearTransactionFilters}>
                Clear filters
              </button>
            </div>
            <div className="budget-transaction-list">
              {visibleTransactions.length ? visibleTransactions.map((transaction) => {
                const isEditingTransaction = editingTransactionId === transaction.id;
                return (
                <article
                  className={`budget-transaction${isEditingTransaction ? " is-editing-transaction" : ""}`}
                  data-kind={transaction.categoryKind === "income" ? "income" : "expense"}
                  key={`${transaction.id}:${transaction.updatedAt}`}
                >
                  <div className="budget-transaction-copy">
                    <div className="budget-transaction-title">
                      <span className={`budget-entry-kind ${transaction.categoryKind === "income" ? "is-income" : "is-expense"}`}>
                        {transaction.categoryKind === "income" ? "Income" : "Expense"}
                      </span>
                      <strong>{transaction.merchant || transaction.description || transaction.categoryName}</strong>
                    </div>
                    <p>{transaction.occurredOn} · {transaction.categoryName} · {transaction.paymentMethod ? paymentMethodLabel(transaction.paymentMethod) : "no payment method"}</p>
                  </div>
                  <div className="budget-transaction-value">
                    <strong className={transaction.categoryKind === "income" ? "is-income" : ""}>
                      {transaction.categoryKind === "income" ? "+" : "−"}{money(transaction.amountRappen)}
                    </strong>
                    <div className="budget-transaction-actions">
                      {transaction.status === "planned" ? (
                        <button className="action-chip" type="button" onClick={() => void markPaid(transaction)}>
                          {transaction.categoryKind === "income" ? "Mark received" : "Mark paid"}
                        </button>
                      ) : (
                        <span>{transaction.categoryKind === "income" ? "received" : "paid"}</span>
                      )}
                      <button
                        aria-expanded={isEditingTransaction}
                        className="action-chip"
                        type="button"
                        onClick={() => setEditingTransactionId((current) => current === transaction.id ? null : transaction.id)}
                      >
                        Reassign
                      </button>
                      <button
                        className="action-chip budget-remove-booking"
                        type="button"
                        onClick={() => void removeTransaction(transaction)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  {isEditingTransaction ? (
                    <form className="budget-transaction-edit" onSubmit={(event) => void saveTransactionCategory(transaction.id, event)}>
                      <label>
                        <span>Category</span>
                        <select name="category_id" defaultValue={String(transaction.categoryId)}>
                          {(transaction.categoryKind === "income" ? incomeCategories : expenseCategories).map((category) => (
                            <option key={category.id} value={category.id}>
                              {categoryLabel(category, categoryMap)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="budget-transaction-edit-actions">
                        <button className="action-chip" type="submit">Save category</button>
                        <button className="action-chip" type="button" onClick={() => setEditingTransactionId(null)}>Cancel</button>
                      </div>
                    </form>
                  ) : null}
                </article>
                );
              }) : <Empty>{hasActiveTransactionFilters ? "No transactions match the selected filters." : "There are no transactions for this month yet."}</Empty>}
            </div>
            {transactionPageCount > 1 ? (
              <nav className="budget-transaction-pagination" aria-label="Transaction pagination">
                <button className="action-chip" type="button" disabled={transactionPage === 1} onClick={() => { setEditingTransactionId(null); setTransactionPage((page) => page - 1); }}>Previous</button>
                <div className="budget-transaction-pages">
                  {Array.from({ length: transactionPageCount }, (_, index) => index + 1).map((page) => (
                    <button key={page} className={`action-chip${page === transactionPage ? " is-active" : ""}`} type="button" aria-current={page === transactionPage ? "page" : undefined} aria-label={`Transaction page ${page}`} onClick={() => { setEditingTransactionId(null); setTransactionPage(page); }}>{page}</button>
                  ))}
                </div>
                <button className="action-chip" type="button" disabled={transactionPage === transactionPageCount} onClick={() => { setEditingTransactionId(null); setTransactionPage((page) => page + 1); }}>Next</button>
              </nav>
            ) : null}
          </section>
        </div>

        <div id="budget-panel-rules" role="tabpanel" aria-labelledby="budget-tab-rules" tabIndex={0} hidden={view !== "rules"} className="budget-view-panel">
          <section className="budget-panel">
            <div className="budget-panel-heading">
              <div>
                <p className="panel-kicker">Recurring</p>
                <h2>Expense and income rules</h2>
                <p className="budget-panel-copy">Each rule remains linked to an editable budget category. Automatic rules are recorded as paid or received on their due date.</p>
              </div>
              <span className="panel-badge">{activeRules.length} rules</span>
            </div>
            {activeRules.length ? (
              <>
                <div className="budget-rule-list">
                  {visibleRules.map((item) => {
                    const ruleFormId = `budget-rule-${item.id}`;
                    const itemCategories = item.categoryKind === "income" ? incomeCategories : expenseCategories;
                    const isEditingRule = editingRuleId === item.id;
                    const ruleAccount = dashboardAccounts.find((account) => account.id === item.accountId) || null;
                    return (
                      <article key={`${item.id}:${item.updatedAt}`} className={`budget-rule-card${isEditingRule ? " is-editing-rule" : ""}`} data-kind={item.categoryKind === "income" ? "income" : "expense"}>
                        {isEditingRule ? (
                          <>
                            <div className="budget-rule-card-heading">
                              <div>
                                <strong>{item.name}</strong>
                                <span>{categoryMap.get(item.categoryId) ? categoryLabel(categoryMap.get(item.categoryId)!, categoryMap) : item.categoryName}</span>
                              </div>
                              <strong>{money(item.amountRappen)}</strong>
                            </div>
                            <form id={ruleFormId} className="budget-rule-edit-grid" onSubmit={(event) => void updateBudgetItemRule(item.id, event)}>
                            <label className="budget-rule-field">
                              <span>Name</span>
                              <input name="name" required defaultValue={item.name} />
                            </label>
                            <label className="budget-rule-field">
                              <span>Category</span>
                              <select name="category_id" defaultValue={String(item.categoryId)}>
                                {itemCategories.map((category) => (
                                  <option key={category.id} value={category.id}>
                                    {categoryLabel(category, categoryMap)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="budget-rule-field budget-rule-money">
                              <span>Amount CHF</span>
                              <input name="amount" type="number" min="0.01" step="0.01" required defaultValue={inputMoney(item.amountRappen)} />
                            </label>
                            <label className="budget-rule-field">
                              <span>Frequency</span>
                              <select name="frequency" defaultValue={item.frequency}>
                                {BUDGET_FREQUENCY_OPTIONS.map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}
                              </select>
                            </label>
                            <label className="budget-rule-field">
                              <span>Payment</span>
                              <select name="payment_method" defaultValue={item.paymentMethod}>
                                {rulePaymentMethodOptions(item.paymentMethod).map((paymentMethod) => (
                                  <option key={paymentMethod} value={paymentMethod}>{paymentMethodLabel(paymentMethod)}</option>
                                ))}
                              </select>
                            </label>
                            <label className="budget-rule-field">
                              <span>Day</span>
                              <input name="due_day" type="number" min="1" max="31" required defaultValue={item.dueDay || 1} />
                            </label>
                            <label className="budget-rule-field">
                              <span>Start</span>
                              <input name="start_date" type="date" required defaultValue={item.startDate} />
                            </label>
                            <label className="budget-rule-field">
                              <span>End</span>
                              <input name="end_date" type="date" defaultValue={item.endDate || ""} />
                            </label>
                            <label className="budget-rule-field">
                              <span>Reserve account</span>
                              <select name="account_id" defaultValue={item.accountId == null ? "" : String(item.accountId)}>
                                <option value="">None</option>
                                {dashboardAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                              </select>
                            </label>
                            <label className="budget-rule-field">
                              <span>Account effect</span>
                              <select name="account_entry_type" title={accountEffectDescription(item.accountEntryType || "credit")} defaultValue={item.accountEntryType || "credit"}>
                                <option value="credit" title="Adds this amount to the reserve account.">Credit account — add money</option>
                                <option value="debit" title="Subtracts this amount from the reserve account.">Debit account — withdraw money</option>
                              </select>
                            </label>
                            <label className="budget-checkbox budget-rule-edit-wide">
                              <input name="auto_book" type="checkbox" defaultChecked={item.autoBook} />
                              <span>Record automatically</span>
                            </label>
                            <div className="budget-rule-actions budget-rule-edit-wide">
                              <button className="action-chip" type="submit">Save</button>
                              <button className="action-chip" type="button" onClick={() => setEditingRuleId(null)}>Cancel</button>
                              <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeBudgetItem(item)}>Remove</button>
                            </div>
                            </form>
                          </>
                        ) : (
                          <div className="budget-rule-overview">
                            <div className="budget-rule-copy">
                              <span className={`budget-entry-kind ${item.categoryKind === "income" ? "is-income" : "is-expense"}`}>{item.categoryKind === "income" ? "Income" : "Expense"}</span>
                              <strong>{item.name}</strong>
                              <p>{categoryMap.get(item.categoryId) ? categoryLabel(categoryMap.get(item.categoryId)!, categoryMap) : item.categoryName} · {frequencyLabel(item.frequency)} · {paymentMethodLabel(item.paymentMethod)}</p>
                              <p>Day {item.dueDay || 1} · {item.autoBook ? "Automatic posting" : "Manual posting"} · {item.startDate}{item.endDate ? ` - ${item.endDate}` : " onwards"}</p>
                            </div>
                            <div className="budget-rule-card-value">
                              <strong>{money(item.amountRappen)}</strong>
                              {ruleAccount ? <span>{ruleAccount.name} · {item.accountEntryType === "debit" ? "Debit" : "Credit"}</span> : null}
                              <div className="budget-rule-actions">
                              <button className="action-chip" type="button" onClick={() => setEditingRuleId(item.id)}>Edit</button>
                              <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeBudgetItem(item)}>Remove</button>
                              </div>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
                {rulePageCount > 1 ? (
                  <nav className="budget-rule-pagination" aria-label="Rule pagination">
                    <button className="action-chip" type="button" disabled={rulePage === 1} onClick={() => { setEditingRuleId(null); setRulePage((page) => page - 1); }}>Previous</button>
                    <div className="budget-rule-pages">
                      {Array.from({ length: rulePageCount }, (_, index) => index + 1).map((page) => (
                        <button key={page} className={`action-chip${page === rulePage ? " is-active" : ""}`} type="button" aria-current={page === rulePage ? "page" : undefined} aria-label={`Page ${page}`} onClick={() => { setEditingRuleId(null); setRulePage(page); }}>{page}</button>
                      ))}
                    </div>
                    <button className="action-chip" type="button" disabled={rulePage === rulePageCount} onClick={() => { setEditingRuleId(null); setRulePage((page) => page + 1); }}>Next</button>
                  </nav>
                ) : null}
              </>
            ) : <Empty>There are no recurring transaction rules yet.</Empty>}
            <details className="budget-details">
              <summary>New rule</summary>
              <div className="budget-scenario-toggle budget-rule-kind" role="group" aria-label="Rule type">
                <button className={ruleKind === "expense" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("expense")}>Expense rule</button>
                <button className={ruleKind === "income" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("income")}>Income rule</button>
              </div>
              {ruleCategories.length ? (
                <form className="budget-form budget-form-compact" onSubmit={(event) => void saveBudgetItem(event)}>
                  <label><span>Name</span><input required value={itemForm.name} onChange={(event) => setItemForm((form) => ({ ...form, name: event.target.value }))} placeholder={ruleKind === "income" ? "Net salary" : "Rent"} /></label>
                  <label><span>Category</span><select required value={itemForm.category_id} onChange={(event) => { const category = categoryMap.get(Number(event.target.value)); setItemForm((form) => ({ ...form, category_id: event.target.value, account_entry_type: category?.kind === "saving" ? "credit" : form.account_entry_type })); }}><option value="">Select</option>{ruleCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label>
                  <label><span>Amount CHF</span><input required type="number" min="0.01" step="0.01" value={itemForm.amount} onChange={(event) => setItemForm((form) => ({ ...form, amount: event.target.value }))} /></label>
                  <label><span>Frequency</span><select value={itemForm.frequency} onChange={(event) => setItemForm((form) => ({ ...form, frequency: event.target.value }))}>{BUDGET_FREQUENCY_OPTIONS.map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}</select></label>
                  <label><span>Day of month</span><input type="number" min="1" max="31" required value={itemForm.due_day} onChange={(event) => setItemForm((form) => ({ ...form, due_day: event.target.value }))} /></label>
                  <label><span>Start</span><input type="date" required value={itemForm.start_date} onChange={(event) => setItemForm((form) => ({ ...form, start_date: event.target.value }))} /></label>
                  <label><span>End (optional)</span><input type="date" value={itemForm.end_date} onChange={(event) => setItemForm((form) => ({ ...form, end_date: event.target.value }))} /></label>
                  <label><span>Payment method</span><select value={itemForm.payment_method} onChange={(event) => setItemForm((form) => ({ ...form, payment_method: event.target.value }))}>{RULE_PAYMENT_METHOD_OPTIONS.map((paymentMethod) => <option key={paymentMethod}>{paymentMethod}</option>)}</select></label>
                  <label><span>Reserve account (optional)</span><select value={itemForm.account_id} onChange={(event) => setItemForm((form) => ({ ...form, account_id: event.target.value, account_entry_type: event.target.value ? "credit" : form.account_entry_type }))}><option value="">None</option>{dashboardAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
                  {itemForm.account_id ? <label><span>Account effect</span><select title={accountEffectDescription(itemForm.account_entry_type)} value={itemForm.account_entry_type} onChange={(event) => setItemForm((form) => ({ ...form, account_entry_type: event.target.value as "credit" | "debit" }))}><option value="credit" title="Adds this amount to the reserve account.">Credit account — add money</option><option value="debit" title="Subtracts this amount from the reserve account.">Debit account — withdraw money</option></select><small>{accountEffectDescription(itemForm.account_entry_type)}</small></label> : null}
                  <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={itemForm.auto_book} onChange={(event) => setItemForm((form) => ({ ...form, auto_book: event.target.checked }))} /><span>Automatically record as {ruleKind === "income" ? "received" : "paid"} on the due date</span></label>
                  <button className="button button-primary" type="submit">{ruleKind === "income" ? "Add income rule" : "Add expense rule"}</button>
                </form>
              ) : (
                <Empty>{ruleKind === "income" ? "An active income category is required for income rules." : "An active expense, savings, or liability category is required for expense rules."}</Empty>
              )}
            </details>
          </section>
        </div>

        <div id="budget-panel-reserves" role="tabpanel" aria-labelledby="budget-tab-reserves" tabIndex={0} hidden={view !== "reserves"} className="budget-view-panel">
        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Reserve accounts</p><h2>Deposit balances</h2><p className="budget-panel-copy">Link paid transfers as credits and annual bills as debits to keep each reserve balance up to date.</p></div></div>
            <div className="budget-goal-grid">{dashboardAccounts.length ? dashboardAccounts.map((account) => <article className="budget-goal-card" key={account.id}><div><strong>{account.name}</strong><span>{money(account.currentRappen)}</span></div><p>Planned transfer this budget month: <strong>{money(account.plannedTransferRappen)}</strong></p><p>Opening balance: {money(account.initialRappen)}{account.notes ? ` · ${account.notes}` : ""}</p><details className="budget-account-edit"><summary>Edit opening balance</summary><form className="budget-inline-form" onSubmit={(event) => void updateAccountOpeningBalance(account, event)}><label>Opening balance CHF<input required name="initial_amount" type="number" min="0" step="0.01" defaultValue={inputMoney(account.initialRappen)} /></label><button className="action-chip" type="submit">Save balance</button></form></details></article>) : <Empty>No reserve accounts have been created yet.</Empty>}</div>
            <details className="budget-details">
              <summary>New reserve account</summary>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void createAccount(event)}>
                <label><span>Name</span><input required value={accountForm.name} onChange={(event) => setAccountForm((form) => ({ ...form, name: event.target.value }))} placeholder="Annual expenses account" /></label>
                <label><span>Opening balance CHF</span><input type="number" min="0" step="0.01" value={accountForm.initial_amount} onChange={(event) => setAccountForm((form) => ({ ...form, initial_amount: event.target.value }))} /></label>
                <label className="budget-form-wide"><span>Notes</span><input value={accountForm.notes} onChange={(event) => setAccountForm((form) => ({ ...form, notes: event.target.value }))} placeholder="Taxes, Serafe and car insurance" /></label>
                <button className="button button-primary" type="submit">Create reserve account</button>
              </form>
            </details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Reserves</p><h2>Annual goals</h2></div></div>
            <div className="budget-goal-grid">{dashboardGoals.length ? dashboardGoals.map((goal) => { const percentage = goal.targetRappen ? Math.min(100, (goal.currentRappen / goal.targetRappen) * 100) : 0; return <article className="budget-goal-card" key={goal.id}><div><strong>{goal.name}</strong><span>{money(goal.currentRappen)} / {money(goal.targetRappen)}</span></div><div className="budget-progress"><span style={{ width: `${percentage}%` }}></span></div><p>{percentage.toFixed(1)}% · {goal.fundingSource || "Funding source not set"}</p></article>; }) : <Empty>No savings or annual goals have been created yet.</Empty>}</div>
            {dashboardGoals.length ? <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addGoalContribution(event)}><label>Goal<select value={goalId} onChange={(event) => setGoalId(event.target.value)}>{dashboardGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}</select></label><label>Contribution CHF<input type="number" min="0.01" step="0.01" required value={goalAmount} onChange={(event) => setGoalAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Contribute</button></form> : null}
            <details className="budget-details">
              <summary>New goal</summary>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void createGoal(event)}>
                <label><span>Name</span><input required value={goalForm.name} onChange={(event) => setGoalForm((form) => ({ ...form, name: event.target.value }))} placeholder="Emergency fund, vacation, taxes" /></label>
                <label><span>Target amount CHF</span><input required type="number" min="0.01" step="0.01" value={goalForm.target_amount} onChange={(event) => setGoalForm((form) => ({ ...form, target_amount: event.target.value }))} /></label>
                <label><span>Starting amount CHF</span><input type="number" min="0" step="0.01" value={goalForm.initial_amount} onChange={(event) => setGoalForm((form) => ({ ...form, initial_amount: event.target.value }))} /></label>
                <label><span>Target date (optional)</span><input type="date" value={goalForm.target_date} onChange={(event) => setGoalForm((form) => ({ ...form, target_date: event.target.value }))} /></label>
                <label><span>Priority</span><input type="number" min="1" max="5" step="1" value={goalForm.priority} onChange={(event) => setGoalForm((form) => ({ ...form, priority: event.target.value }))} /></label>
                <label><span>Funding source</span><input value={goalForm.funding_source} onChange={(event) => setGoalForm((form) => ({ ...form, funding_source: event.target.value }))} placeholder="For example: bonus, side job, savings rate" /></label>
                <label className="budget-form-wide"><span>Notes</span><input value={goalForm.notes} onChange={(event) => setGoalForm((form) => ({ ...form, notes: event.target.value }))} /></label>
                <button className="button button-primary" type="submit">Create goal</button>
              </form>
            </details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Debt tracking</p><h2>Creditors</h2></div></div>
            <div className="budget-creditor-list">{dashboardCreditors.length ? dashboardCreditors.map((creditor) => <article className="budget-creditor" key={creditor.id}><strong>{creditor.name}</strong><span>{money(creditor.openRappen)} outstanding</span><p>{creditor.notes || "No notes"}</p></article>) : <Empty>No creditors have been recorded yet.</Empty>}</div>
            {dashboardCreditors.length ? (
              expenseCategories.length ? (
                <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addCreditorPayment(event)}><label>Creditor<select value={creditorId} onChange={(event) => setCreditorId(event.target.value)}>{dashboardCreditors.map((creditor) => <option key={creditor.id} value={creditor.id}>{creditor.name}</option>)}</select></label><label>Category<select value={creditorCategoryId} onChange={(event) => setCreditorCategoryId(event.target.value)}>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label><label>Repayment CHF<input type="number" min="0.01" step="0.01" required value={creditorAmount} onChange={(event) => setCreditorAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Record repayment</button></form>
              ) : <Empty>An active non-income category is required for repayments.</Empty>
            ) : null}
            <details className="budget-details">
              <summary>New creditor</summary>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void createCreditor(event)}>
                <label><span>Name</span><input required value={creditorForm.name} onChange={(event) => setCreditorForm((form) => ({ ...form, name: event.target.value }))} placeholder="Loan, outstanding invoice" /></label>
                <label><span>Creditor</span><input value={creditorForm.creditor_name} onChange={(event) => setCreditorForm((form) => ({ ...form, creditor_name: event.target.value }))} placeholder="Family, bank, health insurer" /></label>
                <label><span>Original amount CHF</span><input required type="number" min="0" step="0.01" value={creditorForm.original_amount} onChange={(event) => setCreditorForm((form) => ({ ...form, original_amount: event.target.value }))} /></label>
                <label><span>Outstanding amount CHF</span><input type="number" min="0" step="0.01" value={creditorForm.open_amount} onChange={(event) => setCreditorForm((form) => ({ ...form, open_amount: event.target.value }))} placeholder="blank = original amount" /></label>
                <label><span>Monthly payment CHF (optional)</span><input type="number" min="0" step="0.01" value={creditorForm.monthly_payment} onChange={(event) => setCreditorForm((form) => ({ ...form, monthly_payment: event.target.value }))} /></label>
                <label><span>Start date (optional)</span><input type="date" value={creditorForm.start_date} onChange={(event) => setCreditorForm((form) => ({ ...form, start_date: event.target.value }))} /></label>
                <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={creditorForm.is_budgeted} onChange={(event) => setCreditorForm((form) => ({ ...form, is_budgeted: event.target.checked }))} /><span>Monthly repayment is already included in the budget</span></label>
                <label className="budget-form-wide"><span>Notes</span><input value={creditorForm.notes} onChange={(event) => setCreditorForm((form) => ({ ...form, notes: event.target.value }))} /></label>
                <button className="button button-primary" type="submit">Create creditor</button>
              </form>
            </details>
          </section>
        </section>

        </div>

        <div id="budget-panel-annual" role="tabpanel" aria-labelledby="budget-tab-annual" tabIndex={0} hidden={view !== "annual"} className="budget-view-panel">

        {yearOverview ? (
          <section className="budget-panel budget-year-panel" aria-label="Annual budget overview">
            <details className="budget-year-details" open>
              <summary className="budget-setup-summary">
                <span className="budget-setup-title">
                  <span className="panel-kicker">Annual overview</span>
                  <strong>{yearOverview.year} status</strong>
                  <span className="budget-year-summary-copy">
                    {monthName(String(yearOverview.startMonth))} through December · {yearOverview.periodStart} to {yearOverview.periodEnd}
                  </span>
                </span>
                <span className="budget-setup-summary-meta">
                  <span className={`panel-badge ${yearOverview.budgetRemainingRappen < 0 ? "is-danger" : "is-calm"}`}>
                    {money(yearOverview.budgetRemainingRappen)} budget variance
                  </span>
                  <span className="budget-setup-chevron" aria-hidden="true">⌄</span>
                </span>
              </summary>
              <div className="budget-year-content">
                <div className="budget-year-stats" aria-label="Annual totals">
                  <article><span>Income received</span><strong>{money(yearOverview.actualRevenueRappen)}</strong></article>
                  <article><span>Expenses paid</span><strong>{money(yearOverview.spentRappen)}</strong></article>
                  <article><span>Expense plan</span><strong>{money(yearOverview.plannedBudgetRappen)}</strong></article>
                  <article><span>Remaining</span><strong>{money(yearOverview.budgetRemainingRappen)}</strong></article>
                </div>
                <p className="budget-panel-copy">Credits to reserve accounts remain visible in the monthly rows, but are excluded from annual totals and category summaries. Each monthly budget balance is the planned expense budget minus paid expenses. The eventual debit for a bill is counted as the annual expense.</p>
                <div className="budget-year-layout">
                  <div className="budget-table-wrap">
                    <table className="budget-table budget-year-table">
                      <thead>
                        <tr>
                          <th>Month</th>
                          <th>Income</th>
                          <th>Expenses</th>
                          <th>Budget balance</th>
                          <th>Used</th>
                        </tr>
                      </thead>
                      <tbody>
                        {yearOverview.months.map((summary) => (
                          <tr key={summary.month}>
                            <td><strong>{shortMonthLabel(summary.month)}</strong><small>{summary.periodStart} to {summary.periodEnd}</small></td>
                            <td>{money(summary.actualRevenueRappen)}</td>
                            <td>{money(summary.spentRappen)}</td>
                            <td>{money(summary.budgetRemainingRappen)}</td>
                            <td>
                              <div className="budget-year-progress-cell">
                                <span>{summary.budgetProgressPercent.toFixed(1)}%</span>
                                <div className="budget-progress"><span style={{ width: `${Math.min(summary.budgetProgressPercent, 100)}%` }}></span></div>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="budget-year-category-list">
                    {yearOverview.categories.length ? yearOverview.categories.map((category) => {
                      const subcategorySummaries = category.subcategories || [];
                      return (
                        <article className="budget-year-category" data-tone={category.tone} key={category.categoryId}>
                          <div className="budget-category-heading"><strong>{category.categoryName}</strong><span>{money(category.actualRappen)} of {money(category.budgetRappen)}</span></div>
                          <div className="budget-progress"><span style={{ width: `${Math.min(category.progressPercent, 100)}%` }}></span></div>
                          <div className="budget-category-meta"><span>{category.progressPercent.toFixed(1)}% used</span><span>{money(category.remainingRappen)} remaining</span></div>
                          <p className={`budget-year-variance ${category.remainingRappen < 0 ? "is-over" : ""}`}>{annualVarianceLabel(category.remainingRappen, category.monthlyBudgetRappen)}</p>
                          {subcategorySummaries.length > 0 ? (
                            <details className="budget-subcategory-details budget-year-subcategory-details">
                              <summary><span>Subcategories</span><span>{subcategorySummaries.length}</span></summary>
                              <div className="budget-subcategory-list">
                                {subcategorySummaries.map((subcategory) => (
                                  <article className="budget-subcategory-row" data-tone={subcategory.tone} key={subcategory.categoryId}>
                                    <div className="budget-subcategory-heading"><strong>{subcategory.categoryName}</strong><span>{money(subcategory.actualRappen)} of {money(subcategory.budgetRappen)}</span></div>
                                    <div className="budget-progress"><span style={{ width: `${Math.min(subcategory.progressPercent, 100)}%` }}></span></div>
                                    <div className="budget-category-meta"><span>{subcategory.progressPercent.toFixed(1)}% used</span><span>{money(subcategory.remainingRappen)} remaining</span></div>
                                    <p className={`budget-year-variance ${subcategory.remainingRappen < 0 ? "is-over" : ""}`}>{annualVarianceLabel(subcategory.remainingRappen, subcategory.monthlyBudgetRappen)}</p>
                                  </article>
                                ))}
                              </div>
                            </details>
                          ) : null}
                        </article>
                      );
                    }) : <Empty>Create at least one budgeted root category to see annual category totals.</Empty>}
                  </div>
                </div>
              </div>
            </details>
          </section>
        ) : null}

        </div>

        <div id="budget-panel-settings" role="tabpanel" aria-labelledby="budget-tab-settings" tabIndex={0} hidden={view !== "settings"} className="budget-view-panel">
<section className="budget-panel budget-settings-period"><h2>Budget period</h2><p>Adjust the start of the selected salary cycle. Its end follows the next cycle.</p>
        <form className="budget-period-control" onSubmit={(event) => void savePeriodStart(event)}>
          <label>
            <span>Budget month start</span>
            <input
              type="date"
              required
              value={periodStart}
              onChange={(event) => setPeriodStart(event.target.value)}
            />
          </label>
          <button className="action-chip" type="submit">Save start</button>
        </form>
</section>
        <section className="budget-panel budget-setup-panel">
          <details className="budget-setup-details">
            <summary className="budget-setup-summary">
              <span className="budget-setup-title">
                <span className="panel-kicker">Setup</span>
                <strong>Budget structure</strong>
              </span>
              <span className="budget-setup-summary-meta">
                <span className="panel-badge">{categories.length} categories</span>
                <span className="budget-setup-chevron" aria-hidden="true">⌄</span>
              </span>
            </summary>
            <div className="budget-setup-content">
              <div className="budget-setup-intro">
                <p className="budget-panel-copy">All transactions, rules, receipts, and creditor payments link directly to these categories. Root categories define the overview; subcategories help organize entries.</p>
                {categories.length === 0 ? (
                  <button
                    className="button button-secondary"
                    type="button"
                    disabled={addingRecommendedCategories}
                    onClick={() => void addRecommendedCategories()}
                  >
                    {addingRecommendedCategories ? "Adding …" : "Add recommended categories"}
                  </button>
                ) : null}
              </div>
              {categories.length ? (
                <div className="budget-category-groups">
                  <section className="budget-category-group is-income">
                    <div className="budget-category-group-heading">
                      <div>
                        <h3>Income categories</h3>
                        <p>Salary and other incoming funds.</p>
                      </div>
                      <span className="panel-badge">
                        {setupIncomePrimaryCategories.length} primary · {setupIncomeCategories.length - setupIncomePrimaryCategories.length} subcategories
                      </span>
                    </div>
                    {setupIncomePrimaryCategories.length ? (
                      <div className="budget-category-family-list">
                        {setupIncomePrimaryCategories.map(renderCategoryFamily)}
                      </div>
                    ) : (
                      <p className="budget-category-group-empty">No primary income categories yet.</p>
                    )}
                  </section>
                  <section className="budget-category-group is-expense">
                    <div className="budget-category-group-heading">
                      <div>
                        <h3>Expense categories</h3>
                        <p>Expenses, savings, and liabilities.</p>
                      </div>
                      <span className="panel-badge">
                        {setupExpensePrimaryCategories.length} primary · {setupExpenseCategories.length - setupExpensePrimaryCategories.length} subcategories
                      </span>
                    </div>
                    {setupExpensePrimaryCategories.length ? (
                      <div className="budget-category-family-list">
                        {setupExpensePrimaryCategories.map(renderCategoryFamily)}
                      </div>
                    ) : (
                      <p className="budget-category-group-empty">No primary expense categories yet.</p>
                    )}
                  </section>
                </div>
              ) : (
                <Empty>Create categories manually or use the recommended structure to get started.</Empty>
              )}
              <details className="budget-details">
                <summary>New category</summary>
                <form className="budget-form budget-form-compact" onSubmit={(event) => void createCategory(event)}>
                  <label><span>Name</span><input required value={categoryForm.name} onChange={(event) => setCategoryForm((form) => ({ ...form, name: event.target.value }))} placeholder="Housing, groceries, salary" /></label>
                  <label><span>Type</span><select value={categoryForm.kind} onChange={(event) => setCategoryForm((form) => ({ ...form, kind: event.target.value as BudgetCategoryKind, parent_id: "" }))}><option value="expense">Expense</option><option value="income">Income</option><option value="saving">Savings</option><option value="liability">Liability</option></select></label>
                  <label><span>Parent category (optional)</span><select value={categoryForm.parent_id} onChange={(event) => setCategoryForm((form) => ({ ...form, parent_id: event.target.value }))}><option value="">None</option>{rootCategories.filter((category) => category.kind === categoryForm.kind).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
                  <label><span>Budget amount CHF</span><input type="number" min="0" step="0.01" value={categoryForm.budget_amount} onChange={(event) => setCategoryForm((form) => ({ ...form, budget_amount: event.target.value }))} /></label>
                  <label><span>Billing period</span><select value={categoryForm.budget_frequency} onChange={(event) => setCategoryForm((form) => ({ ...form, budget_frequency: event.target.value as BudgetCategoryFrequency }))}>{CATEGORY_BUDGET_FREQUENCY_OPTIONS.map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}</select></label>
                  <label><span>Sort order</span><input type="number" min="0" step="1" value={categoryForm.sort_order} onChange={(event) => setCategoryForm((form) => ({ ...form, sort_order: event.target.value }))} /></label>
                  <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={categoryForm.active} onChange={(event) => setCategoryForm((form) => ({ ...form, active: event.target.checked }))} /><span>Activate the new category immediately</span></label>
                  <button className="button button-primary" type="submit">Create category</button>
                </form>
              </details>
            </div>
          </details>
        </section>

<section className="budget-panel"><h2>Export your budget</h2><div className="hero-actions"><button className="button button-outline" type="button" onClick={() => void downloadExport("json")}>JSON Export</button><button className="button button-outline" type="button" onClick={() => void downloadExport("csv")}>CSV Export</button></div></section>
        </div>

        <EditorDrawer open={editor === "entry"} label="Add transaction" onClose={() => setEditor(null)}>
          <div className="drawer-header"><h2>Add transaction</h2><button className="action-chip" type="button" onClick={() => setEditor(null)}>Close</button></div>
            <div className="budget-panel-heading">
              <div>
                <p className="panel-kicker">Manual entry</p>
                <h2>{transactionKind === "income" ? "Income" : "Expense"}</h2>
              </div>
              <div className="budget-scenario-toggle" role="group" aria-label="Transaction type">
                <button
                  className={transactionKind === "expense" ? "is-active" : ""}
                  type="button"
                  onClick={() => chooseTransactionKind("expense")}
                >
                  Expense
                </button>
                <button
                  className={transactionKind === "income" ? "is-active" : ""}
                  type="button"
                  onClick={() => chooseTransactionKind("income")}
                >
                  Income
                </button>
              </div>
            </div>
            {transactionCategories.length ? (
              <form className="budget-form" onSubmit={(event) => void saveTransaction(event)}>
                <label><span>Date</span><input type="date" required value={transactionForm.date} onChange={(event) => setTransactionForm((form) => ({ ...form, date: event.target.value }))} /></label>
                <label><span>Amount CHF</span><input type="number" min="0.01" step="0.01" required value={transactionForm.amount} onChange={(event) => setTransactionForm((form) => ({ ...form, amount: event.target.value }))} /></label>
                <label><span>Category</span><select required value={transactionForm.category_id} onChange={(event) => { const category = categoryMap.get(Number(event.target.value)); setTransactionForm((form) => ({ ...form, category_id: event.target.value, account_entry_type: category?.kind === "saving" ? "credit" : form.account_entry_type })); }}><option value="">Select</option>{transactionCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label>
                <label><span>{transactionKind === "income" ? "Source / employer" : "Merchant / name"}</span><input value={transactionForm.merchant} onChange={(event) => setTransactionForm((form) => ({ ...form, merchant: event.target.value }))} placeholder={transactionKind === "income" ? "Employer, fire department" : "Coop, canteen"} /></label>
                <label><span>Payment method</span><select value={transactionForm.payment_method} onChange={(event) => setTransactionForm((form) => ({ ...form, payment_method: event.target.value }))}><option>Debit card</option><option>Credit card</option><option>Bank transfer</option><option>Cash</option><option>Twint</option><option>Invoice</option><option>Direct debit</option></select></label>
                <label><span>Reserve account (optional)</span><select value={transactionForm.account_id} onChange={(event) => setTransactionForm((form) => ({ ...form, account_id: event.target.value, account_entry_type: event.target.value ? "credit" : form.account_entry_type }))}><option value="">None</option>{dashboardAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
                {transactionForm.account_id ? <label><span>Account effect</span><select title={accountEffectDescription(transactionForm.account_entry_type)} value={transactionForm.account_entry_type} onChange={(event) => setTransactionForm((form) => ({ ...form, account_entry_type: event.target.value as "credit" | "debit" }))}><option value="credit" title="Adds this amount to the reserve account.">Credit account — add money</option><option value="debit" title="Subtracts this amount from the reserve account.">Debit account — withdraw money</option></select><small>{accountEffectDescription(transactionForm.account_entry_type)}</small></label> : null}
                <label><span>Description</span><input value={transactionForm.description} onChange={(event) => setTransactionForm((form) => ({ ...form, description: event.target.value }))} /></label>
                <div className="drawer-actions">
                  <button className="button button-outline" type="button" onClick={() => setEditor(null)}>Cancel</button>
                  <button className="button button-primary" type="submit">{transactionKind === "income" ? "Save income" : "Save expense"}</button>
                </div>
              </form>
            ) : (
              <Empty>{transactionKind === "income" ? "An active income category is required." : "An active expense, savings, or liability category is required."}</Empty>
            )}

          {editor === "entry" && message ? <p role="status">{message}</p> : null}
        </EditorDrawer>
        <EditorDrawer open={editor === "salary"} label="Record salary" onClose={() => setEditor(null)}>
          <div className="drawer-header"><h2>Record salary</h2><button className="action-chip" type="button" onClick={() => setEditor(null)}>Close</button></div>
            <form className="budget-salary-card" onSubmit={(event) => void saveSalary(event)}>
              <div>
                <p className="panel-kicker">Salary received</p>
                <h2>Record monthly salary</h2>
                <p>
                  Salary already recorded from {dashboard.periodStart} to {dashboard.periodEnd}:{" "}
                  <strong>{money(recordedSalaryRappen)}</strong>
                </p>
              </div>
              {incomeCategories.length ? (
                <>
                  <label>
                    <span>Income category</span>
                    <select value={salaryCategoryId} onChange={(event) => setSalaryCategoryId(event.target.value)}>
                      {incomeCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}
                    </select>
                  </label>
                  <div className="budget-salary-fields">
                    <label>
                      <span>Amount CHF</span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        required
                        value={salaryAmount}
                        onChange={(event) => setSalaryAmount(event.target.value)}
                      />
                    </label>
                    <label>
                      <span>Date received</span>
                      <input
                        type="date"
                        required
                        value={salaryDate}
                        onChange={(event) => setSalaryDate(event.target.value)}
                      />
                    </label>
                  </div>
                  <label className="budget-checkbox">
                    <input
                      type="checkbox"
                      checked={salaryStartsMonth}
                      onChange={(event) => setSalaryStartsMonth(event.target.checked)}
                    />
                    <span>Use this date as the start of the budget month</span>
                  </label>
                  <div className="drawer-actions">
                    <button className="button button-outline" type="button" onClick={() => setEditor(null)}>Cancel</button>
                    <button className="button button-primary" type="submit">Save salary as received</button>
                  </div>
                </>
              ) : (
                <Empty>Create an active income category before recording monthly salary.</Empty>
              )}
            </form>



          {editor === "salary" && message ? <p role="status">{message}</p> : null}
        </EditorDrawer>
        <EditorDrawer open={editor === "receipt"} label="Import receipt" onClose={() => setEditor(null)}>
          <div className="drawer-header"><h2>Import receipt</h2><button className="action-chip" type="button" onClick={() => setEditor(null)}>Close</button></div>
        <section className="budget-panel">
          <div className="budget-panel-heading"><div><p className="panel-kicker">Experimental</p><h2>Scan receipt</h2><p className="budget-panel-copy">A draft is never saved as an expense automatically. A transaction is created only after explicit confirmation.</p></div></div>
          <div className="budget-receipt-layout"><form className="budget-form" onSubmit={(event) => void createReceiptDraft(event)}><label><span>Receipt file or OCR text file</span><input type="file" accept=".txt,text/plain,image/*,application/pdf" onChange={(event) => void readReceiptFile(event)} /></label><label className="budget-form-wide"><span>Recognized text</span><textarea required rows={8} value={receiptText} onChange={(event) => setReceiptText(event.target.value)} placeholder="Coop\n22.06.2026\nVegetables 6.90\nTotal 34.50" /></label><button className="button button-secondary" type="submit">Analyse draft</button></form>{receipt ? expenseCategories.length ? <form className="budget-form budget-receipt-confirm" onSubmit={(event) => void confirmReceipt(event)}><div><strong>{receiptMerchant || "Unknown merchant"}</strong><p>{receipt.lines.length} recognized items · confidence {(receipt.ocrConfidence * 100).toFixed(0)}%</p></div><ul>{receipt.lines.slice(0, 8).map((line) => <li key={line.id}>{line.name}{line.totalPriceRappen != null ? ` · ${money(line.totalPriceRappen)}` : ""}</li>)}</ul><label><span>Date</span><input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label><label><span>Merchant</span><input value={receiptMerchant} onChange={(event) => setReceiptMerchant(event.target.value)} /></label><label><span>Total amount CHF</span><input type="number" min="0.01" step="0.01" required value={receiptAmount} onChange={(event) => setReceiptAmount(event.target.value)} /></label><label><span>Budget category</span><select required value={receiptCategoryId} onChange={(event) => setReceiptCategoryId(event.target.value)}><option value="">Select</option>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label><button className="button button-primary" type="submit">Save reviewed receipt</button></form> : <Empty>An active non-income category is required to confirm the receipt.</Empty> : <Empty>Paste text or choose a text file to create a reviewable receipt draft.</Empty>}</div>
        </section>

          {editor === "receipt" && message ? <p role="status">{message}</p> : null}
        </EditorDrawer>
      </>}
      {message && !editor ? <div className="toast" role="status">{message}</div> : null}
    </section>
  );
}
