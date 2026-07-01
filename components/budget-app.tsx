"use client";

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";

import type {
  BudgetCategory,
  BudgetCategoryKind,
  BudgetCreditor,
  BudgetDashboard,
  BudgetGoal,
  BudgetItem,
  BudgetReceipt,
  BudgetScenario,
  BudgetTransaction,
  UserProfile
} from "@/lib/types";

type BudgetAppProps = { initialUser: UserProfile; embedded?: boolean };
type EntryKind = "expense" | "income";

type TransactionForm = {
  date: string;
  amount: string;
  category_id: string;
  merchant: string;
  payment_method: string;
  description: string;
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
};

type CategoryForm = {
  name: string;
  parent_id: string;
  kind: BudgetCategoryKind;
  monthly_budget: string;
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

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localMonth(): string {
  return localToday().slice(0, 7);
}

function defaultBudgetPeriodStart(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const previousMonth = new Date(year, monthNumber - 2, 1);
  return `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, "0")}-25`;
}

function money(rappen: number): string {
  return new Intl.NumberFormat("de-CH", { style: "currency", currency: "CHF" }).format(rappen / 100);
}

function dateLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("de-CH", { month: "long", year: "numeric" }).format(new Date(year, monthNumber - 1, 1));
}

function inputMoney(rappen: number | null | undefined): string {
  return rappen == null ? "" : (rappen / 100).toFixed(2);
}

function readNumber(value: FormDataEntryValue | string | null | undefined, fallback = 0): number {
  const text = typeof value === "string" ? value : value?.toString() || "";
  return text.trim() ? Number(text) : fallback;
}

function categoryLabel(category: BudgetCategory, categoryMap: Map<number, BudgetCategory>): string {
  const parent = category.parentId == null ? null : categoryMap.get(category.parentId) || null;
  return parent ? `${parent.name} / ${category.name}` : category.name;
}

function initialTransactionForm(): TransactionForm {
  return { date: localToday(), amount: "", category_id: "", merchant: "", payment_method: "Debitkarte", description: "" };
}

function initialItemForm(kind: EntryKind = "expense"): ItemForm {
  return {
    name: "",
    category_id: "",
    amount: "",
    frequency: "monthly",
    start_date: localToday(),
    end_date: "",
    payment_method: kind === "income" ? "Banküberweisung" : "LSV",
    due_day: "1",
    auto_book: kind === "expense"
  };
}

function initialCategoryForm(): CategoryForm {
  return {
    name: "",
    parent_id: "",
    kind: "expense",
    monthly_budget: "",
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

function Empty({ children }: { children: string }) {
  return <p className="budget-empty">{children}</p>;
}

export function BudgetApp({ initialUser, embedded = false }: BudgetAppProps) {
  const [month, setMonth] = useState(localMonth);
  const [scenario, setScenario] = useState<BudgetScenario>("current");
  const [dashboard, setDashboard] = useState<BudgetDashboard | null>(null);
  const [categories, setCategories] = useState<BudgetCategory[]>([]);
  const [items, setItems] = useState<BudgetItem[]>([]);
  const [transactions, setTransactions] = useState<BudgetTransaction[]>([]);
  const [transactionKind, setTransactionKind] = useState<EntryKind>("expense");
  const [transactionForm, setTransactionForm] = useState<TransactionForm>(initialTransactionForm);
  const [ruleKind, setRuleKind] = useState<EntryKind>("expense");
  const [itemForm, setItemForm] = useState<ItemForm>(() => initialItemForm());
  const [categoryForm, setCategoryForm] = useState<CategoryForm>(initialCategoryForm);
  const [goalForm, setGoalForm] = useState<GoalForm>(initialGoalForm);
  const [creditorForm, setCreditorForm] = useState<CreditorForm>(initialCreditorForm);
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
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const categoryMap = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories]
  );
  const rootCategories = useMemo(
    () => categories.filter((category) => category.parentId === null),
    [categories]
  );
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
  const salaryCategory = incomeCategories.find((category) => String(category.id) === salaryCategoryId) || null;
  const recordedSalaryRappen = salaryCategory
    ? transactions
        .filter(
          (transaction) =>
            transaction.categoryId === salaryCategory.id && transaction.status === "paid"
        )
        .reduce((total, transaction) => total + transaction.amountRappen, 0)
    : 0;
  const visibleTransactions = transactions.filter(
    (transaction) => transaction.status !== "cancelled"
  );
  const dashboardGoals: BudgetGoal[] = dashboard?.goals || [];
  const dashboardCreditors: BudgetCreditor[] = dashboard?.creditors || [];

  async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
    const response = await fetch(url, {
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options
    });
    const payload = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    if (response.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent(embedded ? "/#budget" : "/budget")}`;
      throw new Error("Authentication required.");
    }
    if (!response.ok) throw new Error(payload?.error || "Request failed.");
    return payload as T;
  }

  async function refresh(): Promise<void> {
    setLoading(true);
    try {
      const [nextDashboard, categoryPayload, itemPayload, transactionPayload] = await Promise.all([
        fetchJson<BudgetDashboard>(`/api/budget/dashboard?month=${month}&scenario=${scenario}`),
        fetchJson<{ categories: BudgetCategory[] }>("/api/budget/categories"),
        fetchJson<{ items: BudgetItem[] }>("/api/budget/items"),
        fetchJson<{ transactions: BudgetTransaction[] }>(`/api/budget/transactions?month=${month}`)
      ]);
      setDashboard(nextDashboard);
      setCategories(categoryPayload.categories);
      setItems(itemPayload.items);
      setTransactions(transactionPayload.transactions);
      setSalaryAmount((current) => current || (nextDashboard.safeIncomeRappen > 0 ? inputMoney(nextDashboard.safeIncomeRappen) : ""));
      setPeriodStart(nextDashboard.periodStart);
      setSalaryDate(nextDashboard.periodStart);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load the budget.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [month, scenario]);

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
    setMessage(text);
    window.setTimeout(() => setMessage((current) => (current === text ? null : current)), 3_400);
  }

  function categoryPayloadFromFormData(formData: FormData) {
    return {
      name: formData.get("name")?.toString() || "",
      parent_id: formData.get("parent_id")?.toString() ? Number(formData.get("parent_id")) : null,
      kind: (formData.get("kind")?.toString() || "expense") as BudgetCategoryKind,
      monthly_budget: readNumber(formData.get("monthly_budget")),
      yearly_budget: 0,
      active: formData.get("active") === "on",
      sort_order: readNumber(formData.get("sort_order"))
    };
  }

  async function saveTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/transactions", { method: "POST", body: JSON.stringify({ ...transactionForm, amount: Number(transactionForm.amount), category_id: Number(transactionForm.category_id), source: "manual", status: "paid", is_budget_relevant: true, is_tax_relevant: false, notes: "" }) });
      setTransactionForm(initialTransactionForm());
      await refresh();
      notify(transactionKind === "income" ? "Einnahme erfasst." : "Kosten erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Buchung konnte nicht gespeichert werden.");
    }
  }

  async function saveSalary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!salaryCategory) {
      notify("Lege zuerst mindestens eine aktive Einnahmenkategorie an.");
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
          merchant: "Arbeitgeber",
          payment_method: "Banküberweisung",
          source: "manual",
          description: "Monatslohn",
          notes: "",
          status: "paid",
          is_budget_relevant: true,
          is_tax_relevant: true
        })
      });
      await refresh();
      notify("Gehalt als erhaltene Einnahme erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Gehalt konnte nicht gespeichert werden.");
    }
  }

  async function savePeriodStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/period?month=${month}`, {
        method: "PATCH",
        body: JSON.stringify({ start_date: periodStart })
      });
      await refresh();
      notify("Start des Budgetmonats aktualisiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Budgetmonat konnte nicht aktualisiert werden.");
    }
  }

  async function markPaid(transaction: BudgetTransaction) {
    try {
      await fetchJson(`/api/budget/transactions/${transaction.id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) });
      await refresh();
      notify(transaction.categoryKind === "income" ? "Einnahme als erhalten markiert." : "Kosten als bezahlt markiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Status konnte nicht aktualisiert werden.");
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
      await refresh();
      notify("Buchung neu verknüpft.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Buchung konnte nicht neu verknüpft werden.");
    }
  }

  async function removeTransaction(transaction: BudgetTransaction) {
    const isRecurring = transaction.source === "recurring";
    const confirmed = window.confirm(
      isRecurring
        ? "Diese Buchung nur für den angezeigten Budgetmonat entfernen? Die Regel bleibt für zukünftige Monate aktiv."
        : "Diese Buchung endgültig entfernen?"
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
      await refresh();
      notify("Buchung entfernt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Buchung konnte nicht entfernt werden.");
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
          due_day: Number(itemForm.due_day),
          end_date: itemForm.end_date || null,
          due_month: null,
          is_active: true,
          notes: ""
        })
      });
      setItemForm(initialItemForm(ruleKind));
      await refresh();
      notify(ruleKind === "income" ? "Einnahmenregel angelegt." : "Kostenregel angelegt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Regel konnte nicht gespeichert werden.");
    }
  }

  async function updateBudgetItemRule(itemId: number, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await fetchJson(`/api/budget/items/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify({
          category_id: Number(form.get("category_id")),
          due_day: Number(form.get("due_day")),
          auto_book: form.get("auto_book") === "on"
        })
      });
      await refresh();
      notify("Regel aktualisiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Regel konnte nicht aktualisiert werden.");
    }
  }

  async function removeBudgetItem(item: BudgetItem) {
    const confirmed = window.confirm("Diese Regel endgültig entfernen?");
    if (!confirmed) return;
    try {
      await fetchJson(`/api/budget/items/${item.id}`, { method: "DELETE" });
      await refresh();
      notify("Regel entfernt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Regel konnte nicht entfernt werden.");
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
      notify("Bitte einen gültigen Budgetbetrag eingeben.");
      return;
    }
    try {
      await fetchJson(`/api/budget/categories/${categoryId}`, { method: "PATCH", body: JSON.stringify(scenario === "current" ? { monthly_budget: value } : { target_monthly_budget: value }) });
      await refresh();
      notify("Budget aktualisiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Budget konnte nicht aktualisiert werden.");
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
          monthly_budget: readNumber(categoryForm.monthly_budget),
          yearly_budget: 0,
          active: categoryForm.active,
          sort_order: readNumber(categoryForm.sort_order)
        })
      });
      setCategoryForm(initialCategoryForm());
      await refresh();
      notify("Kategorie angelegt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Kategorie konnte nicht angelegt werden.");
    }
  }

  async function updateCategory(categoryId: number, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/categories/${categoryId}`, {
        method: "PATCH",
        body: JSON.stringify(categoryPayloadFromFormData(new FormData(event.currentTarget)))
      });
      await refresh();
      notify("Kategorie gespeichert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Kategorie konnte nicht gespeichert werden.");
    }
  }

  async function removeCategory(category: BudgetCategory) {
    const confirmed = window.confirm(`Kategorie "${category.name}" entfernen?`);
    if (!confirmed) return;
    try {
      await fetchJson(`/api/budget/categories/${category.id}`, { method: "DELETE" });
      await refresh();
      notify("Kategorie entfernt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Kategorie konnte nicht entfernt werden.");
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
      await refresh();
      notify("Ziel angelegt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ziel konnte nicht angelegt werden.");
    }
  }

  async function addGoalContribution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson(`/api/budget/goals/${goalId}/contributions`, { method: "POST", body: JSON.stringify({ amount: Number(goalAmount), date: localToday(), notes: "Manuelle Einzahlung" }) });
      setGoalAmount("");
      await refresh();
      notify("Einzahlung zum Ziel erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ziel konnte nicht aktualisiert werden.");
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
          notes: "Manuelle Rückzahlung"
        })
      });
      setCreditorAmount("");
      await refresh();
      notify("Rückzahlung erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Rückzahlung konnte nicht gespeichert werden.");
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
      await refresh();
      notify("Kreditor angelegt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Kreditor konnte nicht angelegt werden.");
    }
  }

  async function readReceiptFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setReceiptFileName(file.name);
    if (!file.type.startsWith("text/") && !file.name.toLowerCase().endsWith(".txt")) {
      notify("Der lokale OCR-Adapter erwartet aktuell erkannten Text. Füge den OCR-Text aus Foto oder PDF unten ein.");
      return;
    }
    setReceiptText(await file.text());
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
      notify("Belegentwurf erstellt. Prüfe ihn vor der Speicherung.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Beleg konnte nicht analysiert werden.");
    }
  }

  async function confirmReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!receipt) return;
    try {
      await fetchJson(`/api/budget/receipts/${receipt.id}/confirm`, { method: "POST", body: JSON.stringify({ date: receiptDate, amount: Number(receiptAmount), category_id: Number(receiptCategoryId), merchant: receiptMerchant, payment_method: "Debitkarte", notes: "Aus bestätigtem Beleg" }) });
      setReceipt(null);
      setReceiptText("");
      setReceiptFileName("");
      await refresh();
      notify("Beleg als Ausgabe gespeichert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Beleg konnte nicht bestätigt werden.");
    }
  }

  return (
    <div className={`budget-shell${embedded ? " budget-embedded" : ""}`}>
      {embedded ? (
        <header className="module-header-card budget-module-header">
          <div>
            <p className="eyebrow">Budget module</p>
            <h2>Personal finance cockpit</h2>
            <p className="budget-panel-copy">Plan fixed costs, record monthly spending, and keep reserves visible.</p>
          </div>
          <div className="budget-topbar-actions">
            <a className="button button-outline" href="/api/budget/export">JSON Export</a>
            <a className="button button-outline" href="/api/budget/export?format=csv">CSV Export</a>
          </div>
        </header>
      ) : (
        <header className="budget-topbar">
        <div>
          <p className="eyebrow">Monura</p>
          <h1>Budget</h1>
          <p className="budget-subtitle">Privates Finanzcockpit · {initialUser.displayName || initialUser.username}</p>
        </div>
        <div className="budget-topbar-actions">
          <a className="button button-outline" href="/">Pantry</a>
          <a className="button button-outline" href="/api/budget/export">JSON Export</a>
          <a className="button button-outline" href="/api/budget/export?format=csv">CSV Export</a>
          <a className="button button-secondary" href="/auth/logout">Abmelden</a>
        </div>
        </header>
      )}

      <section className="budget-controls" aria-label="Budget selection">
        <label>
          <span>Budgetmonat (Endmonat)</span>
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
        </label>
        <div className="budget-scenario-toggle" role="group" aria-label="Budget scenario">
          <button className={scenario === "current" ? "is-active" : ""} type="button" onClick={() => setScenario("current")}>Aktueller Plan</button>
          <button className={scenario === "target" ? "is-active" : ""} type="button" onClick={() => setScenario("target")}>Zielzustand</button>
        </div>
        <form className="budget-period-control" onSubmit={(event) => void savePeriodStart(event)}>
          <label>
            <span>Start des Budgetmonats</span>
            <input
              type="date"
              required
              value={periodStart}
              onChange={(event) => setPeriodStart(event.target.value)}
            />
          </label>
          <button className="action-chip" type="submit">Start speichern</button>
        </form>
        <p>
          {dashboard
            ? `Budgetzeitraum: ${dashboard.periodStart} bis ${dashboard.periodEnd}.`
            : `${dateLabel(month)} wird geladen.`}
        </p>
      </section>

      {loading || !dashboard ? <section className="budget-panel"><p>Lade Budget …</p></section> : <>
        <section className="budget-panel">
          <div className="budget-panel-heading">
            <div>
              <p className="panel-kicker">Setup</p>
              <h2>Budgetstruktur</h2>
              <p className="budget-panel-copy">Alle Buchungen, Regeln, Belege und Kreditorzahlungen verweisen direkt auf diese Kategorien. Hauptkategorien definieren die Übersicht, Unterkategorien helfen nur bei der Zuordnung.</p>
            </div>
            <span className="panel-badge">{categories.length} Kategorien</span>
          </div>
          {categories.length ? (
            <div className="budget-category-manager">
              {categories.map((category) => {
                const parentOptions = rootCategories.filter((candidate) => candidate.id !== category.id);
                return (
                  <form
                    className="budget-category-editor"
                    key={`${category.id}:${category.updatedAt}`}
                    onSubmit={(event) => void updateCategory(category.id, event)}
                  >
                    <div className="budget-category-editor-head">
                      <strong>{category.parentId == null ? "Hauptkategorie" : "Unterkategorie"}</strong>
                      <span>{category.parentId == null ? "Erscheint direkt in der Budgetübersicht" : categoryLabel(category, categoryMap)}</span>
                    </div>
                    <label>
                      <span>Name</span>
                      <input name="name" required defaultValue={category.name} />
                    </label>
                    <label>
                      <span>Art</span>
                      <select name="kind" defaultValue={category.kind}>
                        <option value="expense">Kosten</option>
                        <option value="income">Einnahme</option>
                        <option value="saving">Sparen</option>
                        <option value="liability">Verbindlichkeit</option>
                      </select>
                    </label>
                    <label>
                      <span>Oberkategorie</span>
                      <select name="parent_id" defaultValue={category.parentId == null ? "" : String(category.parentId)}>
                        <option value="">Keine</option>
                        {parentOptions.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Aktuelles Monatsbudget CHF</span>
                      <input name="monthly_budget" type="number" min="0" step="0.01" defaultValue={inputMoney(category.monthlyBudgetRappen)} />
                    </label>
                    <label>
                      <span>Sortierung</span>
                      <input name="sort_order" type="number" min="0" step="1" defaultValue={String(category.sortOrder)} />
                    </label>
                    <label className="budget-checkbox">
                      <input name="active" type="checkbox" defaultChecked={category.active} />
                      <span>Aktiv</span>
                    </label>
                    <div className="budget-inline-actions">
                      <button className="action-chip" type="submit">Speichern</button>
                      <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeCategory(category)}>
                        Entfernen
                      </button>
                    </div>
                  </form>
                );
              })}
            </div>
          ) : (
            <Empty>Dieses Budget startet leer. Lege zuerst die Kategorien an, auf die Buchungen und Regeln verweisen sollen.</Empty>
          )}
          <details className="budget-details">
            <summary>Neue Kategorie</summary>
            <form className="budget-form budget-form-compact" onSubmit={(event) => void createCategory(event)}>
              <label><span>Name</span><input required value={categoryForm.name} onChange={(event) => setCategoryForm((form) => ({ ...form, name: event.target.value }))} placeholder="Wohnen, Lebensmittel, Lohn" /></label>
              <label><span>Art</span><select value={categoryForm.kind} onChange={(event) => setCategoryForm((form) => ({ ...form, kind: event.target.value as BudgetCategoryKind, parent_id: "" }))}><option value="expense">Kosten</option><option value="income">Einnahme</option><option value="saving">Sparen</option><option value="liability">Verbindlichkeit</option></select></label>
              <label><span>Oberkategorie optional</span><select value={categoryForm.parent_id} onChange={(event) => setCategoryForm((form) => ({ ...form, parent_id: event.target.value }))}><option value="">Keine</option>{rootCategories.filter((category) => category.kind === categoryForm.kind).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
              <label><span>Aktuelles Monatsbudget CHF</span><input type="number" min="0" step="0.01" value={categoryForm.monthly_budget} onChange={(event) => setCategoryForm((form) => ({ ...form, monthly_budget: event.target.value }))} /></label>
              <label><span>Sortierung</span><input type="number" min="0" step="1" value={categoryForm.sort_order} onChange={(event) => setCategoryForm((form) => ({ ...form, sort_order: event.target.value }))} /></label>
              <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={categoryForm.active} onChange={(event) => setCategoryForm((form) => ({ ...form, active: event.target.checked }))} /><span>Neue Kategorie direkt aktiv schalten</span></label>
              <button className="button button-primary" type="submit">Kategorie anlegen</button>
            </form>
          </details>
        </section>

        <section className="budget-summary-grid" aria-label="Budget summary">
          <article className="budget-stat"><span>Geplante Einnahmen</span><strong>{money(dashboard.plannedRevenueRappen || dashboard.safeIncomeRappen)}</strong><small>inklusive automatischer Einnahmenregeln</small></article>
          <article className="budget-stat is-income"><span>Einnahmen erhalten</span><strong>{money(dashboard.actualRevenueRappen)}</strong><small>manuell oder automatisch verbucht</small></article>
          <article className="budget-stat"><span>Geplante Kosten</span><strong>{money(dashboard.plannedBudgetRappen)}</strong><small>{scenario === "current" ? "aktueller Plan" : "langfristiger Zielplan"}</small></article>
          <article className="budget-stat"><span>Kosten verbucht</span><strong>{money(dashboard.spentRappen)}</strong><small>{dashboard.budgetProgressPercent.toFixed(1)} % des Kostenbudgets</small></article>
          <article className={`budget-stat ${dashboard.actualBalanceRappen < 0 ? "is-danger" : "is-calm"}`}><span>Ist-Saldo</span><strong>{money(dashboard.actualBalanceRappen)}</strong><small>Einnahmen minus verbuchte Kosten</small></article>
        </section>

        <section className="budget-layout-main">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Budget vs. Ist</p><h2>Hauptkategorien</h2><p className="budget-panel-copy">Nur Hauptkategorien erscheinen hier. Unterkategorien rollen in ihre Oberkategorie ein.</p></div><span className="panel-badge">{money(dashboard.budgetRemainingRappen)} im Budget</span></div>
            <div className="budget-category-list">
              {dashboard.categories.length ? dashboard.categories.map((category) => (
                <article className="budget-category-card" data-tone={category.tone} key={category.categoryId}>
                  <div className="budget-category-heading"><strong>{category.categoryName}</strong><span>{money(category.actualRappen)} von {money(category.budgetRappen)}</span></div>
                  <div className="budget-progress"><span style={{ width: `${Math.min(category.progressPercent, 100)}%` }}></span></div>
                  <div className="budget-category-meta"><span>{category.progressPercent.toFixed(1)} % verbraucht</span><span>{money(category.remainingRappen)} verbleibend</span><span>{money(category.plannedRappen)} Fixkosten geplant</span></div>
                  <form className="budget-inline-form" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("budget")?.toString() || ""; void saveBudgetAmount(category.categoryId, value); }}>
                    <label>Budget <input name="budget" type="number" min="0" step="0.01" defaultValue={inputMoney(category.budgetRappen)} /></label><button className="action-chip" type="submit">Speichern</button>
                  </form>
                </article>
              )) : <Empty>Lege zuerst mindestens eine Hauptkategorie mit Budget an, damit hier Monatswerte erscheinen.</Empty>}
            </div>
          </section>

          <aside className="budget-panel budget-actions-panel">
            <form className="budget-salary-card" onSubmit={(event) => void saveSalary(event)}>
              <div>
                <p className="panel-kicker">Gehalt erhalten</p>
                <h2>Monatslohn eintragen</h2>
                <p>
                  Im Zeitraum {dashboard.periodStart} bis {dashboard.periodEnd} bereits als Gehalt erfasst:{" "}
                  <strong>{money(recordedSalaryRappen)}</strong>
                </p>
              </div>
              {incomeCategories.length ? (
                <>
                  <label>
                    <span>Einnahmenkategorie</span>
                    <select value={salaryCategoryId} onChange={(event) => setSalaryCategoryId(event.target.value)}>
                      {incomeCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}
                    </select>
                  </label>
                  <div className="budget-salary-fields">
                    <label>
                      <span>Betrag CHF</span>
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
                      <span>Eingangsdatum</span>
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
                    <span>Dieses Eingangsdatum als Start des Budgetmonats verwenden</span>
                  </label>
                  <button className="button button-primary" type="submit">
                    Gehalt als erhalten speichern
                  </button>
                </>
              ) : (
                <Empty>Lege zuerst eine aktive Einnahmenkategorie an, damit der Monatslohn verknüpft werden kann.</Empty>
              )}
            </form>

            <div className="budget-panel-heading">
              <div>
                <p className="panel-kicker">Manuell erfassen</p>
                <h2>{transactionKind === "income" ? "Einnahme" : "Kosten"}</h2>
              </div>
              <div className="budget-scenario-toggle" role="group" aria-label="Buchungsart">
                <button
                  className={transactionKind === "expense" ? "is-active" : ""}
                  type="button"
                  onClick={() => chooseTransactionKind("expense")}
                >
                  Kosten
                </button>
                <button
                  className={transactionKind === "income" ? "is-active" : ""}
                  type="button"
                  onClick={() => chooseTransactionKind("income")}
                >
                  Einnahme
                </button>
              </div>
            </div>
            {transactionCategories.length ? (
              <form className="budget-form" onSubmit={(event) => void saveTransaction(event)}>
                <label><span>Datum</span><input type="date" required value={transactionForm.date} onChange={(event) => setTransactionForm((form) => ({ ...form, date: event.target.value }))} /></label>
                <label><span>Betrag CHF</span><input type="number" min="0.01" step="0.01" required value={transactionForm.amount} onChange={(event) => setTransactionForm((form) => ({ ...form, amount: event.target.value }))} /></label>
                <label><span>Kategorie</span><select required value={transactionForm.category_id} onChange={(event) => setTransactionForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{transactionCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label>
                <label><span>{transactionKind === "income" ? "Quelle / Arbeitgeber" : "Händler / Name"}</span><input value={transactionForm.merchant} onChange={(event) => setTransactionForm((form) => ({ ...form, merchant: event.target.value }))} placeholder={transactionKind === "income" ? "Arbeitgeber, Feuerwehr" : "Coop, Kantine"} /></label>
                <label><span>Zahlungsart</span><select value={transactionForm.payment_method} onChange={(event) => setTransactionForm((form) => ({ ...form, payment_method: event.target.value }))}><option>Debitkarte</option><option>Kreditkarte</option><option>Banküberweisung</option><option>Bar</option><option>Twint</option><option>Rechnung</option><option>LSV</option></select></label>
                <label><span>Beschreibung</span><input value={transactionForm.description} onChange={(event) => setTransactionForm((form) => ({ ...form, description: event.target.value }))} /></label>
                <button className="button button-primary" type="submit">{transactionKind === "income" ? "Einnahme speichern" : "Kosten speichern"}</button>
              </form>
            ) : (
              <Empty>{transactionKind === "income" ? "Es fehlt noch eine aktive Einnahmenkategorie." : "Es fehlt noch eine aktive Kosten-, Spar- oder Verbindlichkeitskategorie."}</Empty>
            )}
          </aside>
        </section>

        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading">
              <div>
                <p className="panel-kicker">Wiederkehrend</p>
                <h2>Kosten- und Einnahmenregeln</h2>
                <p className="budget-panel-copy">Jede Regel bleibt auf eine editierbare Budgetkategorie verknüpft. Automatische Regeln werden am Fälligkeitstag direkt als bezahlt oder erhalten verbucht.</p>
              </div>
              <span className="panel-badge">{items.filter((item) => item.isActive).length} Regeln</span>
            </div>
            <div className="budget-table-wrap">
              <table className="budget-table budget-rules-table">
                <thead>
                  <tr><th>Name</th><th>Art</th><th>Rhythmus</th><th>Betrag</th><th>Verknüpfung und Automatik</th></tr>
                </thead>
                <tbody>
                  {items.filter((item) => item.isActive).length ? items.filter((item) => item.isActive).map((item) => (
                    <tr key={`${item.id}:${item.updatedAt}`}>
                      <td><strong>{item.name}</strong><small>{categoryMap.get(item.categoryId) ? categoryLabel(categoryMap.get(item.categoryId)!, categoryMap) : item.categoryName}</small></td>
                      <td><span className={`budget-entry-kind ${item.categoryKind === "income" ? "is-income" : "is-expense"}`}>{item.categoryKind === "income" ? "Einnahme" : "Kosten"}</span></td>
                      <td>{item.frequency}</td>
                      <td>{money(item.amountRappen)}</td>
                      <td>
                        <form className="budget-rule-settings" onSubmit={(event) => void updateBudgetItemRule(item.id, event)}>
                          <label>
                            <span>Kategorie</span>
                            <select name="category_id" defaultValue={String(item.categoryId)}>
                              {(item.categoryKind === "income" ? incomeCategories : expenseCategories).map((category) => (
                                <option key={category.id} value={category.id}>
                                  {categoryLabel(category, categoryMap)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Tag</span>
                            <input name="due_day" type="number" min="1" max="31" required defaultValue={item.dueDay || 1} />
                          </label>
                          <label className="budget-checkbox">
                            <input name="auto_book" type="checkbox" defaultChecked={item.autoBook} />
                            <span>Automatisch verbuchen</span>
                          </label>
                          <button className="action-chip" type="submit">Speichern</button>
                          <button className="action-chip budget-remove-booking" type="button" onClick={() => void removeBudgetItem(item)}>Entfernen</button>
                        </form>
                      </td>
                    </tr>
                  )) : <tr><td colSpan={5}><Empty>Es gibt noch keine Regeln für wiederkehrende Buchungen.</Empty></td></tr>}
                </tbody>
              </table>
            </div>
            <details className="budget-details">
              <summary>Neue Regel</summary>
              <div className="budget-scenario-toggle budget-rule-kind" role="group" aria-label="Regelart">
                <button className={ruleKind === "expense" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("expense")}>Kostenregel</button>
                <button className={ruleKind === "income" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("income")}>Einnahmenregel</button>
              </div>
              {ruleCategories.length ? (
                <form className="budget-form budget-form-compact" onSubmit={(event) => void saveBudgetItem(event)}>
                  <label><span>Name</span><input required value={itemForm.name} onChange={(event) => setItemForm((form) => ({ ...form, name: event.target.value }))} placeholder={ruleKind === "income" ? "Netto-Lohn" : "Miete"} /></label>
                  <label><span>Kategorie</span><select required value={itemForm.category_id} onChange={(event) => setItemForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{ruleCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label>
                  <label><span>Betrag CHF</span><input required type="number" min="0.01" step="0.01" value={itemForm.amount} onChange={(event) => setItemForm((form) => ({ ...form, amount: event.target.value }))} /></label>
                  <label><span>Rhythmus</span><select value={itemForm.frequency} onChange={(event) => setItemForm((form) => ({ ...form, frequency: event.target.value }))}><option value="monthly">monatlich</option><option value="quarterly">quartalsweise</option><option value="semiannual">halbjährlich</option><option value="yearly">jährlich</option><option value="one_time">einmalig</option></select></label>
                  <label><span>Tag im Monat</span><input type="number" min="1" max="31" required value={itemForm.due_day} onChange={(event) => setItemForm((form) => ({ ...form, due_day: event.target.value }))} /></label>
                  <label><span>Start</span><input type="date" required value={itemForm.start_date} onChange={(event) => setItemForm((form) => ({ ...form, start_date: event.target.value }))} /></label>
                  <label><span>Ende optional</span><input type="date" value={itemForm.end_date} onChange={(event) => setItemForm((form) => ({ ...form, end_date: event.target.value }))} /></label>
                  <label><span>Zahlungsart</span><select value={itemForm.payment_method} onChange={(event) => setItemForm((form) => ({ ...form, payment_method: event.target.value }))}><option>LSV</option><option>Banküberweisung</option><option>Rechnung</option><option>Kreditkarte</option><option>Bar</option><option>Twint</option></select></label>
                  <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={itemForm.auto_book} onChange={(event) => setItemForm((form) => ({ ...form, auto_book: event.target.checked }))} /><span>Am Fälligkeitstag automatisch als {ruleKind === "income" ? "erhalten" : "bezahlt"} verbuchen</span></label>
                  <button className="button button-primary" type="submit">{ruleKind === "income" ? "Einnahmenregel hinzufügen" : "Kostenregel hinzufügen"}</button>
                </form>
              ) : (
                <Empty>{ruleKind === "income" ? "Für Einnahmenregeln fehlt noch eine aktive Einnahmenkategorie." : "Für Kostenregeln fehlt noch eine aktive Kosten-, Spar- oder Verbindlichkeitskategorie."}</Empty>
              )}
            </details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Monat</p><h2>Buchungen</h2><p className="budget-panel-copy">Bestehende Buchungen können auf eine andere Budgetkategorie umverknüpft werden.</p></div><span className="panel-badge">{visibleTransactions.length}</span></div>
            <div className="budget-transaction-list">
              {visibleTransactions.length ? visibleTransactions.map((transaction) => (
                <article className="budget-transaction" key={`${transaction.id}:${transaction.updatedAt}`}>
                  <div>
                    <span className={`budget-entry-kind ${transaction.categoryKind === "income" ? "is-income" : "is-expense"}`}>
                      {transaction.categoryKind === "income" ? "Einnahme" : "Kosten"}
                    </span>
                    <strong>{transaction.merchant || transaction.description || transaction.categoryName}</strong>
                    <p>{transaction.occurredOn} · {transaction.categoryName} · {transaction.paymentMethod || "keine Zahlungsart"}</p>
                    <form className="budget-inline-form budget-inline-edit" onSubmit={(event) => void saveTransactionCategory(transaction.id, event)}>
                      <label>
                        Kategorie
                        <select name="category_id" defaultValue={String(transaction.categoryId)}>
                          {(transaction.categoryKind === "income" ? incomeCategories : expenseCategories).map((category) => (
                            <option key={category.id} value={category.id}>
                              {categoryLabel(category, categoryMap)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="action-chip" type="submit">Neu verknüpfen</button>
                    </form>
                  </div>
                  <div className="budget-transaction-value">
                    <strong className={transaction.categoryKind === "income" ? "is-income" : ""}>
                      {transaction.categoryKind === "income" ? "+" : "−"}{money(transaction.amountRappen)}
                    </strong>
                    <div className="budget-transaction-actions">
                      {transaction.status === "planned" ? (
                        <button className="action-chip" type="button" onClick={() => void markPaid(transaction)}>
                          {transaction.categoryKind === "income" ? "Als erhalten" : "Als bezahlt"}
                        </button>
                      ) : (
                        <span>{transaction.categoryKind === "income" ? "erhalten" : "bezahlt"}</span>
                      )}
                      <button
                        className="action-chip budget-remove-booking"
                        type="button"
                        onClick={() => void removeTransaction(transaction)}
                      >
                        Entfernen
                      </button>
                    </div>
                  </div>
                </article>
              )) : <Empty>Für diesen Monat gibt es noch keine Buchungen.</Empty>}
            </div>
          </section>
        </section>

        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Reserven</p><h2>Jahresziele</h2></div></div>
            <div className="budget-goal-grid">{dashboardGoals.length ? dashboardGoals.map((goal) => { const percentage = goal.targetRappen ? Math.min(100, (goal.currentRappen / goal.targetRappen) * 100) : 0; return <article className="budget-goal-card" key={goal.id}><div><strong>{goal.name}</strong><span>{money(goal.currentRappen)} / {money(goal.targetRappen)}</span></div><div className="budget-progress"><span style={{ width: `${percentage}%` }}></span></div><p>{percentage.toFixed(1)} % · {goal.fundingSource || "Finanzierungsquelle offen"}</p></article>; }) : <Empty>Es wurden noch keine Spar- oder Jahresziele angelegt.</Empty>}</div>
            {dashboardGoals.length ? <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addGoalContribution(event)}><label>Ziel<select value={goalId} onChange={(event) => setGoalId(event.target.value)}>{dashboardGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}</select></label><label>Einzahlung CHF<input type="number" min="0.01" step="0.01" required value={goalAmount} onChange={(event) => setGoalAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Einzahlen</button></form> : null}
            <details className="budget-details">
              <summary>Neues Ziel</summary>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void createGoal(event)}>
                <label><span>Name</span><input required value={goalForm.name} onChange={(event) => setGoalForm((form) => ({ ...form, name: event.target.value }))} placeholder="Notgroschen, Ferien, Steuern" /></label>
                <label><span>Zielbetrag CHF</span><input required type="number" min="0.01" step="0.01" value={goalForm.target_amount} onChange={(event) => setGoalForm((form) => ({ ...form, target_amount: event.target.value }))} /></label>
                <label><span>Startbetrag CHF</span><input type="number" min="0" step="0.01" value={goalForm.initial_amount} onChange={(event) => setGoalForm((form) => ({ ...form, initial_amount: event.target.value }))} /></label>
                <label><span>Zieldatum optional</span><input type="date" value={goalForm.target_date} onChange={(event) => setGoalForm((form) => ({ ...form, target_date: event.target.value }))} /></label>
                <label><span>Priorität</span><input type="number" min="1" max="5" step="1" value={goalForm.priority} onChange={(event) => setGoalForm((form) => ({ ...form, priority: event.target.value }))} /></label>
                <label><span>Finanzierungsquelle</span><input value={goalForm.funding_source} onChange={(event) => setGoalForm((form) => ({ ...form, funding_source: event.target.value }))} placeholder="z. B. Bonus, Nebenjob, Sparrate" /></label>
                <label className="budget-form-wide"><span>Notiz</span><input value={goalForm.notes} onChange={(event) => setGoalForm((form) => ({ ...form, notes: event.target.value }))} /></label>
                <button className="button button-primary" type="submit">Ziel anlegen</button>
              </form>
            </details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Ohne Druck</p><h2>Kreditoren</h2></div></div>
            <div className="budget-creditor-list">{dashboardCreditors.length ? dashboardCreditors.map((creditor) => <article className="budget-creditor" key={creditor.id}><strong>{creditor.name}</strong><span>{money(creditor.openRappen)} offen</span><p>{creditor.notes || "Keine Notiz"}</p></article>) : <Empty>Es wurden noch keine Kreditoren erfasst.</Empty>}</div>
            {dashboardCreditors.length ? (
              expenseCategories.length ? (
                <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addCreditorPayment(event)}><label>Kreditor<select value={creditorId} onChange={(event) => setCreditorId(event.target.value)}>{dashboardCreditors.map((creditor) => <option key={creditor.id} value={creditor.id}>{creditor.name}</option>)}</select></label><label>Kategorie<select value={creditorCategoryId} onChange={(event) => setCreditorCategoryId(event.target.value)}>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label><label>Rückzahlung CHF<input type="number" min="0.01" step="0.01" required value={creditorAmount} onChange={(event) => setCreditorAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Rückzahlung erfassen</button></form>
              ) : <Empty>Für Rückzahlungen fehlt noch eine aktive Nicht-Einnahmenkategorie.</Empty>
            ) : null}
            <details className="budget-details">
              <summary>Neuer Kreditor</summary>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void createCreditor(event)}>
                <label><span>Bezeichnung</span><input required value={creditorForm.name} onChange={(event) => setCreditorForm((form) => ({ ...form, name: event.target.value }))} placeholder="Darlehen, offene Rechnung" /></label>
                <label><span>Gläubiger</span><input value={creditorForm.creditor_name} onChange={(event) => setCreditorForm((form) => ({ ...form, creditor_name: event.target.value }))} placeholder="Vater, Bank, Krankenkasse" /></label>
                <label><span>Ursprungsbetrag CHF</span><input required type="number" min="0" step="0.01" value={creditorForm.original_amount} onChange={(event) => setCreditorForm((form) => ({ ...form, original_amount: event.target.value }))} /></label>
                <label><span>Noch offen CHF</span><input type="number" min="0" step="0.01" value={creditorForm.open_amount} onChange={(event) => setCreditorForm((form) => ({ ...form, open_amount: event.target.value }))} placeholder="leer = Ursprungsbetrag" /></label>
                <label><span>Monatsrate optional CHF</span><input type="number" min="0" step="0.01" value={creditorForm.monthly_payment} onChange={(event) => setCreditorForm((form) => ({ ...form, monthly_payment: event.target.value }))} /></label>
                <label><span>Startdatum optional</span><input type="date" value={creditorForm.start_date} onChange={(event) => setCreditorForm((form) => ({ ...form, start_date: event.target.value }))} /></label>
                <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={creditorForm.is_budgeted} onChange={(event) => setCreditorForm((form) => ({ ...form, is_budgeted: event.target.checked }))} /><span>Monatliche Rückzahlung bereits im Budget berücksichtigt</span></label>
                <label className="budget-form-wide"><span>Notiz</span><input value={creditorForm.notes} onChange={(event) => setCreditorForm((form) => ({ ...form, notes: event.target.value }))} /></label>
                <button className="button button-primary" type="submit">Kreditor anlegen</button>
              </form>
            </details>
          </section>
        </section>

        <section className="budget-panel">
          <div className="budget-panel-heading"><div><p className="panel-kicker">Experimentell</p><h2>Beleg scannen</h2><p className="budget-panel-copy">Ein Entwurf wird nie automatisch als Ausgabe gespeichert. Erst die explizite Bestätigung erzeugt eine Buchung.</p></div></div>
          <div className="budget-receipt-layout"><form className="budget-form" onSubmit={(event) => void createReceiptDraft(event)}><label><span>Belegdatei oder OCR-Textdatei</span><input type="file" accept=".txt,text/plain,image/*,application/pdf" onChange={(event) => void readReceiptFile(event)} /></label><label className="budget-form-wide"><span>Erkannter Text</span><textarea required rows={8} value={receiptText} onChange={(event) => setReceiptText(event.target.value)} placeholder="Coop\n22.06.2026\nGemüse 6.90\nTotal 34.50" /></label><button className="button button-secondary" type="submit">Entwurf analysieren</button></form>{receipt ? expenseCategories.length ? <form className="budget-form budget-receipt-confirm" onSubmit={(event) => void confirmReceipt(event)}><div><strong>{receiptMerchant || "Unbekannter Händler"}</strong><p>{receipt.lines.length} erkannte Positionen · Konfidenz {(receipt.ocrConfidence * 100).toFixed(0)} %</p></div><ul>{receipt.lines.slice(0, 8).map((line) => <li key={line.id}>{line.name}{line.totalPriceRappen != null ? ` · ${money(line.totalPriceRappen)}` : ""}</li>)}</ul><label><span>Datum</span><input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label><label><span>Händler</span><input value={receiptMerchant} onChange={(event) => setReceiptMerchant(event.target.value)} /></label><label><span>Gesamtbetrag CHF</span><input type="number" min="0.01" step="0.01" required value={receiptAmount} onChange={(event) => setReceiptAmount(event.target.value)} /></label><label><span>Budgetkategorie</span><select required value={receiptCategoryId} onChange={(event) => setReceiptCategoryId(event.target.value)}><option value="">Auswählen</option>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category, categoryMap)}</option>)}</select></label><button className="button button-primary" type="submit">Geprüften Beleg speichern</button></form> : <Empty>Für die Bestätigung des Belegs fehlt noch eine aktive Nicht-Einnahmenkategorie.</Empty> : <Empty>Text einfügen oder eine Textdatei wählen, um einen prüfbaren Belegentwurf zu erzeugen.</Empty>}</div>
        </section>
      </>}
      {message ? <div className="toast">{message}</div> : null}
    </div>
  );
}
