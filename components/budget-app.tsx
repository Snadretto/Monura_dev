"use client";

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";

import type {
  BudgetCategory,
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

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localMonth(): string {
  return localToday().slice(0, 7);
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
  const [salaryAmount, setSalaryAmount] = useState("");
  const [salaryDate, setSalaryDate] = useState(localToday);
  const [salaryStartsMonth, setSalaryStartsMonth] = useState(true);
  const [periodStart, setPeriodStart] = useState(`${localMonth()}-25`);
  const [goalId, setGoalId] = useState("");
  const [goalAmount, setGoalAmount] = useState("");
  const [creditorId, setCreditorId] = useState("");
  const [creditorAmount, setCreditorAmount] = useState("");
  const [receiptText, setReceiptText] = useState("");
  const [receiptFileName, setReceiptFileName] = useState("");
  const [receipt, setReceipt] = useState<BudgetReceipt | null>(null);
  const [receiptCategoryId, setReceiptCategoryId] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("");
  const [receiptDate, setReceiptDate] = useState(localToday());
  const [receiptMerchant, setReceiptMerchant] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const leafCategories = useMemo(
    () => categories.filter((category) => category.active && category.parentId !== null),
    [categories]
  );
  const expenseCategories = useMemo(
    () => leafCategories.filter((category) => category.kind !== "income"),
    [leafCategories]
  );
  const incomeCategories = useMemo(
    () => leafCategories.filter((category) => category.kind === "income"),
    [leafCategories]
  );
  const transactionCategories = transactionKind === "income" ? incomeCategories : expenseCategories;
  const ruleCategories = ruleKind === "income" ? incomeCategories : expenseCategories;
  const salaryCategory =
    incomeCategories.find((category) => category.name === "Sicherer Monatslohn") ||
    incomeCategories[0] ||
    null;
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
      setSalaryAmount((current) => current || inputMoney(nextDashboard.safeIncomeRappen));
      setPeriodStart(nextDashboard.periodStart);
      setSalaryDate(nextDashboard.periodStart);
      setGoalId((current) => current || String(nextDashboard.goals[0]?.id || ""));
      setCreditorId((current) => current || String(nextDashboard.creditors[0]?.id || ""));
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
    const defaultStart = `${month}-25`;
    setPeriodStart(defaultStart);
    setSalaryDate(defaultStart);
  }, [month]);

  function notify(text: string) {
    setMessage(text);
    window.setTimeout(() => setMessage((current) => (current === text ? null : current)), 3_400);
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
      notify("Keine Einnahmenkategorie für das Gehalt gefunden.");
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
          due_day: Number(form.get("due_day")),
          auto_book: form.get("auto_book") === "on"
        })
      });
      await refresh();
      notify("Regeldatum und Automatik aktualisiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Regel konnte nicht aktualisiert werden.");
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
      await fetchJson(`/api/budget/creditors/${creditorId}/payments`, { method: "POST", body: JSON.stringify({ amount: Number(creditorAmount), date: localToday(), notes: "Manuelle Rückzahlung" }) });
      setCreditorAmount("");
      await refresh();
      notify("Rückzahlung erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Rückzahlung konnte nicht gespeichert werden.");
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

  const dashboardGoals: BudgetGoal[] = dashboard?.goals || [];
  const dashboardCreditors: BudgetCreditor[] = dashboard?.creditors || [];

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
          <span>Monat</span>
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
        <section className="budget-summary-grid" aria-label="Budget summary">
          <article className="budget-stat"><span>Geplante Einnahmen</span><strong>{money(dashboard.plannedRevenueRappen || dashboard.safeIncomeRappen)}</strong><small>inklusive automatischer Einnahmenregeln</small></article>
          <article className="budget-stat is-income"><span>Einnahmen erhalten</span><strong>{money(dashboard.actualRevenueRappen)}</strong><small>manuell oder automatisch verbucht</small></article>
          <article className="budget-stat"><span>Geplante Kosten</span><strong>{money(dashboard.plannedBudgetRappen)}</strong><small>{scenario === "current" ? "aktueller Plan" : "langfristiger Zielplan"}</small></article>
          <article className="budget-stat"><span>Kosten verbucht</span><strong>{money(dashboard.spentRappen)}</strong><small>{dashboard.budgetProgressPercent.toFixed(1)} % des Kostenbudgets</small></article>
          <article className={`budget-stat ${dashboard.actualBalanceRappen < 0 ? "is-danger" : "is-calm"}`}><span>Ist-Saldo</span><strong>{money(dashboard.actualBalanceRappen)}</strong><small>Einnahmen minus verbuchte Kosten</small></article>
        </section>

        <section className="budget-layout-main">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Budget vs. Ist</p><h2>Kategorien</h2></div><span className="panel-badge">{money(dashboard.budgetRemainingRappen)} im Budget</span></div>
            <div className="budget-category-list">
              {dashboard.categories.map((category) => (
                <article className="budget-category-card" data-tone={category.tone} key={category.categoryId}>
                  <div className="budget-category-heading"><strong>{category.categoryName}</strong><span>{money(category.actualRappen)} von {money(category.budgetRappen)}</span></div>
                  <div className="budget-progress"><span style={{ width: `${Math.min(category.progressPercent, 100)}%` }}></span></div>
                  <div className="budget-category-meta"><span>{category.progressPercent.toFixed(1)} % verbraucht</span><span>{money(category.remainingRappen)} verbleibend</span><span>{money(category.plannedRappen)} Fixkosten geplant</span></div>
                  <form className="budget-inline-form" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("budget")?.toString() || ""; void saveBudgetAmount(category.categoryId, value); }}>
                    <label>Budget <input name="budget" type="number" min="0" step="0.01" defaultValue={inputMoney(category.budgetRappen)} /></label><button className="action-chip" type="submit">Speichern</button>
                  </form>
                </article>
              ))}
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
              <button className="button button-primary" type="submit" disabled={!salaryCategory}>
                Gehalt als erhalten speichern
              </button>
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
            <form className="budget-form" onSubmit={(event) => void saveTransaction(event)}>
              <label><span>Datum</span><input type="date" required value={transactionForm.date} onChange={(event) => setTransactionForm((form) => ({ ...form, date: event.target.value }))} /></label>
              <label><span>Betrag CHF</span><input type="number" min="0.01" step="0.01" required value={transactionForm.amount} onChange={(event) => setTransactionForm((form) => ({ ...form, amount: event.target.value }))} /></label>
              <label><span>Kategorie</span><select required value={transactionForm.category_id} onChange={(event) => setTransactionForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{transactionCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
              <label><span>{transactionKind === "income" ? "Quelle / Arbeitgeber" : "Händler / Name"}</span><input value={transactionForm.merchant} onChange={(event) => setTransactionForm((form) => ({ ...form, merchant: event.target.value }))} placeholder={transactionKind === "income" ? "Arbeitgeber, Feuerwehr" : "Coop, Kantine"} /></label>
              <label><span>Zahlungsart</span><select value={transactionForm.payment_method} onChange={(event) => setTransactionForm((form) => ({ ...form, payment_method: event.target.value }))}><option>Debitkarte</option><option>Kreditkarte</option><option>Banküberweisung</option><option>Bar</option><option>Twint</option><option>Rechnung</option><option>LSV</option></select></label>
              <label><span>Beschreibung</span><input value={transactionForm.description} onChange={(event) => setTransactionForm((form) => ({ ...form, description: event.target.value }))} /></label>
              <button className="button button-primary" type="submit">{transactionKind === "income" ? "Einnahme speichern" : "Kosten speichern"}</button>
            </form>
          </aside>
        </section>

        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading">
              <div>
                <p className="panel-kicker">Wiederkehrend</p>
                <h2>Kosten- und Einnahmenregeln</h2>
                <p className="budget-panel-copy">Automatische Regeln werden am Fälligkeitstag direkt als bezahlt oder erhalten verbucht.</p>
              </div>
              <span className="panel-badge">{items.filter((item) => item.isActive).length} Regeln</span>
            </div>
            <div className="budget-table-wrap">
              <table className="budget-table budget-rules-table">
                <thead>
                  <tr><th>Name</th><th>Art</th><th>Rhythmus</th><th>Betrag</th><th>Fälligkeit und Automatik</th></tr>
                </thead>
                <tbody>
                  {items.filter((item) => item.isActive).map((item) => (
                    <tr key={item.id}>
                      <td><strong>{item.name}</strong><small>{item.categoryName}</small></td>
                      <td><span className={`budget-entry-kind ${item.categoryKind === "income" ? "is-income" : "is-expense"}`}>{item.categoryKind === "income" ? "Einnahme" : "Kosten"}</span></td>
                      <td>{item.frequency}</td>
                      <td>{money(item.amountRappen)}</td>
                      <td>
                        <form className="budget-rule-settings" onSubmit={(event) => void updateBudgetItemRule(item.id, event)}>
                          <label>
                            <span>Tag</span>
                            <input name="due_day" type="number" min="1" max="31" required defaultValue={item.dueDay || 1} />
                          </label>
                          <label className="budget-checkbox">
                            <input name="auto_book" type="checkbox" defaultChecked={item.autoBook} />
                            <span>Automatisch verbuchen</span>
                          </label>
                          <button className="action-chip" type="submit">Speichern</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details className="budget-details">
              <summary>Neue Regel</summary>
              <div className="budget-scenario-toggle budget-rule-kind" role="group" aria-label="Regelart">
                <button className={ruleKind === "expense" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("expense")}>Kostenregel</button>
                <button className={ruleKind === "income" ? "is-active" : ""} type="button" onClick={() => chooseRuleKind("income")}>Einnahmenregel</button>
              </div>
              <form className="budget-form budget-form-compact" onSubmit={(event) => void saveBudgetItem(event)}>
                <label><span>Name</span><input required value={itemForm.name} onChange={(event) => setItemForm((form) => ({ ...form, name: event.target.value }))} placeholder={ruleKind === "income" ? "Netto-Lohn" : "Miete"} /></label>
                <label><span>Kategorie</span><select required value={itemForm.category_id} onChange={(event) => setItemForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{ruleCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
                <label><span>Betrag CHF</span><input required type="number" min="0.01" step="0.01" value={itemForm.amount} onChange={(event) => setItemForm((form) => ({ ...form, amount: event.target.value }))} /></label>
                <label><span>Rhythmus</span><select value={itemForm.frequency} onChange={(event) => setItemForm((form) => ({ ...form, frequency: event.target.value }))}><option value="monthly">monatlich</option><option value="quarterly">quartalsweise</option><option value="semiannual">halbjährlich</option><option value="yearly">jährlich</option><option value="one_time">einmalig</option></select></label>
                <label><span>Tag im Monat</span><input type="number" min="1" max="31" required value={itemForm.due_day} onChange={(event) => setItemForm((form) => ({ ...form, due_day: event.target.value }))} /></label>
                <label><span>Start</span><input type="date" required value={itemForm.start_date} onChange={(event) => setItemForm((form) => ({ ...form, start_date: event.target.value }))} /></label>
                <label><span>Ende optional</span><input type="date" value={itemForm.end_date} onChange={(event) => setItemForm((form) => ({ ...form, end_date: event.target.value }))} /></label>
                <label><span>Zahlungsart</span><select value={itemForm.payment_method} onChange={(event) => setItemForm((form) => ({ ...form, payment_method: event.target.value }))}><option>LSV</option><option>Banküberweisung</option><option>Rechnung</option><option>Kreditkarte</option><option>Bar</option><option>Twint</option></select></label>
                <label className="budget-checkbox budget-form-wide"><input type="checkbox" checked={itemForm.auto_book} onChange={(event) => setItemForm((form) => ({ ...form, auto_book: event.target.checked }))} /><span>Am Fälligkeitstag automatisch als {ruleKind === "income" ? "erhalten" : "bezahlt"} verbuchen</span></label>
                <button className="button button-primary" type="submit">{ruleKind === "income" ? "Einnahmenregel hinzufügen" : "Kostenregel hinzufügen"}</button>
              </form>
            </details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Monat</p><h2>Buchungen</h2></div><span className="panel-badge">{visibleTransactions.length}</span></div>
            <div className="budget-transaction-list">
              {visibleTransactions.length ? visibleTransactions.map((transaction) => (
                <article className="budget-transaction" key={transaction.id}>
                  <div>
                    <span className={`budget-entry-kind ${transaction.categoryKind === "income" ? "is-income" : "is-expense"}`}>
                      {transaction.categoryKind === "income" ? "Einnahme" : "Kosten"}
                    </span>
                    <strong>{transaction.merchant || transaction.description || transaction.categoryName}</strong>
                    <p>{transaction.occurredOn} · {transaction.categoryName} · {transaction.paymentMethod || "keine Zahlungsart"}</p>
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
            <div className="budget-goal-grid">{dashboardGoals.map((goal) => { const percentage = goal.targetRappen ? Math.min(100, (goal.currentRappen / goal.targetRappen) * 100) : 0; return <article className="budget-goal-card" key={goal.id}><div><strong>{goal.name}</strong><span>{money(goal.currentRappen)} / {money(goal.targetRappen)}</span></div><div className="budget-progress"><span style={{ width: `${percentage}%` }}></span></div><p>{percentage.toFixed(1)} % · {goal.fundingSource || "Finanzierungsquelle offen"}</p></article>; })}</div>
            <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addGoalContribution(event)}><label>Ziel<select value={goalId} onChange={(event) => setGoalId(event.target.value)}>{dashboardGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}</select></label><label>Einzahlung CHF<input type="number" min="0.01" step="0.01" required value={goalAmount} onChange={(event) => setGoalAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Einzahlen</button></form>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Ohne Druck</p><h2>Kreditoren</h2></div></div>
            <div className="budget-creditor-list">{dashboardCreditors.map((creditor) => <article className="budget-creditor" key={creditor.id}><strong>{creditor.name}</strong><span>{money(creditor.openRappen)} offen</span><p>{creditor.notes || "Keine Notiz"}</p></article>)}</div>
            <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addCreditorPayment(event)}><label>Kreditor<select value={creditorId} onChange={(event) => setCreditorId(event.target.value)}>{dashboardCreditors.map((creditor) => <option key={creditor.id} value={creditor.id}>{creditor.name}</option>)}</select></label><label>Rückzahlung CHF<input type="number" min="0.01" step="0.01" required value={creditorAmount} onChange={(event) => setCreditorAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Rückzahlung erfassen</button></form>
          </section>
        </section>

        <section className="budget-panel">
          <div className="budget-panel-heading"><div><p className="panel-kicker">Experimentell</p><h2>Beleg scannen</h2><p className="budget-panel-copy">Ein Entwurf wird nie automatisch als Ausgabe gespeichert. Erst die explizite Bestätigung erzeugt eine Buchung.</p></div></div>
          <div className="budget-receipt-layout"><form className="budget-form" onSubmit={(event) => void createReceiptDraft(event)}><label><span>Belegdatei oder OCR-Textdatei</span><input type="file" accept=".txt,text/plain,image/*,application/pdf" onChange={(event) => void readReceiptFile(event)} /></label><label className="budget-form-wide"><span>Erkannter Text</span><textarea required rows={8} value={receiptText} onChange={(event) => setReceiptText(event.target.value)} placeholder="Coop\n22.06.2026\nGemüse 6.90\nTotal 34.50" /></label><button className="button button-secondary" type="submit">Entwurf analysieren</button></form>{receipt ? <form className="budget-form budget-receipt-confirm" onSubmit={(event) => void confirmReceipt(event)}><div><strong>{receiptMerchant || "Unbekannter Händler"}</strong><p>{receipt.lines.length} erkannte Positionen · Konfidenz {(receipt.ocrConfidence * 100).toFixed(0)} %</p></div><ul>{receipt.lines.slice(0, 8).map((line) => <li key={line.id}>{line.name}{line.totalPriceRappen != null ? ` · ${money(line.totalPriceRappen)}` : ""}</li>)}</ul><label><span>Datum</span><input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label><label><span>Händler</span><input value={receiptMerchant} onChange={(event) => setReceiptMerchant(event.target.value)} /></label><label><span>Gesamtbetrag CHF</span><input type="number" min="0.01" step="0.01" required value={receiptAmount} onChange={(event) => setReceiptAmount(event.target.value)} /></label><label><span>Budgetkategorie</span><select required value={receiptCategoryId} onChange={(event) => setReceiptCategoryId(event.target.value)}><option value="">Auswählen</option>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><button className="button button-primary" type="submit">Geprüften Beleg speichern</button></form> : <Empty>Text einfügen oder eine Textdatei wählen, um einen prüfbaren Belegentwurf zu erzeugen.</Empty>}</div>
        </section>
      </>}
      {message ? <div className="toast">{message}</div> : null}
    </div>
  );
}
