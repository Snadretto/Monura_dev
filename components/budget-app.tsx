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
  const [transactionForm, setTransactionForm] = useState<TransactionForm>(initialTransactionForm);
  const [itemForm, setItemForm] = useState<ItemForm>({ name: "", category_id: "", amount: "", frequency: "monthly", start_date: localToday(), end_date: "", payment_method: "LSV" });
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
      notify("Buchung erfasst.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Buchung konnte nicht gespeichert werden.");
    }
  }

  async function markPaid(transaction: BudgetTransaction) {
    try {
      await fetchJson(`/api/budget/transactions/${transaction.id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) });
      await refresh();
      notify("Fixkosten als bezahlt markiert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Status konnte nicht aktualisiert werden.");
    }
  }

  async function saveBudgetItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await fetchJson("/api/budget/items", { method: "POST", body: JSON.stringify({ ...itemForm, amount: Number(itemForm.amount), category_id: Number(itemForm.category_id), end_date: itemForm.end_date || null, due_day: 1, due_month: null, is_active: true, notes: "" }) });
      setItemForm({ name: "", category_id: "", amount: "", frequency: "monthly", start_date: localToday(), end_date: "", payment_method: "LSV" });
      await refresh();
      notify("Fixkostenregel angelegt.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Fixkostenregel konnte nicht gespeichert werden.");
    }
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
        <p>{dateLabel(month)} · Fixkosten werden einmalig als geplante Buchungen vorbereitet.</p>
      </section>

      {loading || !dashboard ? <section className="budget-panel"><p>Lade Budget …</p></section> : <>
        <section className="budget-summary-grid" aria-label="Budget summary">
          <article className="budget-stat"><span>Sicherer Monatslohn</span><strong>{money(dashboard.safeIncomeRappen)}</strong><small>ohne variable Zulagen</small></article>
          <article className="budget-stat"><span>Monatsbudget</span><strong>{money(dashboard.plannedBudgetRappen)}</strong><small>{scenario === "current" ? "aktueller Plan" : "langfristiger Zielplan"}</small></article>
          <article className="budget-stat"><span>Bereits ausgegeben</span><strong>{money(dashboard.spentRappen)}</strong><small>{dashboard.budgetProgressPercent.toFixed(1)} % des Budgets</small></article>
          <article className={`budget-stat ${dashboard.unallocatedRappen < 0 ? "is-danger" : "is-calm"}`}><span>Freier Puffer</span><strong>{money(dashboard.unallocatedRappen)}</strong><small>nach geplantem Monatsbudget</small></article>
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
                    <label>Budget <input name="budget" type="number" min="0" step="0.05" defaultValue={inputMoney(category.budgetRappen)} /></label><button className="action-chip" type="submit">Speichern</button>
                  </form>
                </article>
              ))}
            </div>
          </section>

          <aside className="budget-panel budget-actions-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Schnell erfassen</p><h2>Ausgabe oder Einkommen</h2></div></div>
            <form className="budget-form" onSubmit={(event) => void saveTransaction(event)}>
              <label><span>Datum</span><input type="date" required value={transactionForm.date} onChange={(event) => setTransactionForm((form) => ({ ...form, date: event.target.value }))} /></label>
              <label><span>Betrag CHF</span><input type="number" min="0.01" step="0.05" required value={transactionForm.amount} onChange={(event) => setTransactionForm((form) => ({ ...form, amount: event.target.value }))} /></label>
              <label><span>Kategorie</span><select required value={transactionForm.category_id} onChange={(event) => setTransactionForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{leafCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
              <label><span>Händler / Name</span><input value={transactionForm.merchant} onChange={(event) => setTransactionForm((form) => ({ ...form, merchant: event.target.value }))} placeholder="Coop, Kantine, Pikettdienst" /></label>
              <label><span>Zahlungsart</span><select value={transactionForm.payment_method} onChange={(event) => setTransactionForm((form) => ({ ...form, payment_method: event.target.value }))}><option>Debitkarte</option><option>Kreditkarte</option><option>Bar</option><option>Twint</option><option>Rechnung</option><option>LSV</option></select></label>
              <label><span>Beschreibung</span><input value={transactionForm.description} onChange={(event) => setTransactionForm((form) => ({ ...form, description: event.target.value }))} /></label>
              <button className="button button-primary" type="submit">Buchung speichern</button>
            </form>
          </aside>
        </section>

        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Wiederkehrend</p><h2>Fixkosten</h2></div><span className="panel-badge">{items.filter((item) => item.isActive).length} Regeln</span></div>
            <div className="budget-table-wrap"><table className="budget-table"><thead><tr><th>Name</th><th>Kategorie</th><th>Rhythmus</th><th>Betrag</th><th>Status</th></tr></thead><tbody>{items.filter((item) => item.isActive).map((item) => <tr key={item.id}><td>{item.name}</td><td>{item.categoryName}</td><td>{item.frequency}</td><td>{money(item.amountRappen)}</td><td>{item.endDate ? `bis ${item.endDate}` : "aktiv"}</td></tr>)}</tbody></table></div>
            <details className="budget-details"><summary>Neue Fixkostenregel</summary><form className="budget-form budget-form-compact" onSubmit={(event) => void saveBudgetItem(event)}><label><span>Name</span><input required value={itemForm.name} onChange={(event) => setItemForm((form) => ({ ...form, name: event.target.value }))} /></label><label><span>Kategorie</span><select required value={itemForm.category_id} onChange={(event) => setItemForm((form) => ({ ...form, category_id: event.target.value }))}><option value="">Auswählen</option>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label><span>Betrag CHF</span><input required type="number" min="0.01" step="0.05" value={itemForm.amount} onChange={(event) => setItemForm((form) => ({ ...form, amount: event.target.value }))} /></label><label><span>Rhythmus</span><select value={itemForm.frequency} onChange={(event) => setItemForm((form) => ({ ...form, frequency: event.target.value }))}><option value="monthly">monatlich</option><option value="quarterly">quartalsweise</option><option value="semiannual">halbjährlich</option><option value="yearly">jährlich</option><option value="one_time">einmalig</option></select></label><label><span>Start</span><input type="date" required value={itemForm.start_date} onChange={(event) => setItemForm((form) => ({ ...form, start_date: event.target.value }))} /></label><label><span>Ende optional</span><input type="date" value={itemForm.end_date} onChange={(event) => setItemForm((form) => ({ ...form, end_date: event.target.value }))} /></label><button className="button button-primary" type="submit">Fixkostenregel hinzufügen</button></form></details>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Monat</p><h2>Buchungen</h2></div><span className="panel-badge">{transactions.length}</span></div>
            <div className="budget-transaction-list">{transactions.length ? transactions.map((transaction) => <article className="budget-transaction" key={transaction.id}><div><strong>{transaction.merchant || transaction.description || transaction.categoryName}</strong><p>{transaction.occurredOn} · {transaction.categoryName} · {transaction.paymentMethod || "keine Zahlungsart"}</p></div><div className="budget-transaction-value"><strong className={transaction.categoryKind === "income" ? "is-income" : ""}>{transaction.categoryKind === "income" ? "+" : "−"}{money(transaction.amountRappen)}</strong>{transaction.status === "planned" ? <button className="action-chip" type="button" onClick={() => void markPaid(transaction)}>Bezahlt</button> : <span>{transaction.status === "paid" ? "bezahlt" : transaction.status}</span>}</div></article>) : <Empty>Für diesen Monat gibt es noch keine Buchungen.</Empty>}</div>
          </section>
        </section>

        <section className="budget-layout-secondary">
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Reserven</p><h2>Jahresziele</h2></div></div>
            <div className="budget-goal-grid">{dashboardGoals.map((goal) => { const percentage = goal.targetRappen ? Math.min(100, (goal.currentRappen / goal.targetRappen) * 100) : 0; return <article className="budget-goal-card" key={goal.id}><div><strong>{goal.name}</strong><span>{money(goal.currentRappen)} / {money(goal.targetRappen)}</span></div><div className="budget-progress"><span style={{ width: `${percentage}%` }}></span></div><p>{percentage.toFixed(1)} % · {goal.fundingSource || "Finanzierungsquelle offen"}</p></article>; })}</div>
            <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addGoalContribution(event)}><label>Ziel<select value={goalId} onChange={(event) => setGoalId(event.target.value)}>{dashboardGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.name}</option>)}</select></label><label>Einzahlung CHF<input type="number" min="0.01" step="0.05" required value={goalAmount} onChange={(event) => setGoalAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Einzahlen</button></form>
          </section>
          <section className="budget-panel">
            <div className="budget-panel-heading"><div><p className="panel-kicker">Ohne Druck</p><h2>Kreditoren</h2></div></div>
            <div className="budget-creditor-list">{dashboardCreditors.map((creditor) => <article className="budget-creditor" key={creditor.id}><strong>{creditor.name}</strong><span>{money(creditor.openRappen)} offen</span><p>{creditor.notes || "Keine Notiz"}</p></article>)}</div>
            <form className="budget-inline-form budget-contribution-form" onSubmit={(event) => void addCreditorPayment(event)}><label>Kreditor<select value={creditorId} onChange={(event) => setCreditorId(event.target.value)}>{dashboardCreditors.map((creditor) => <option key={creditor.id} value={creditor.id}>{creditor.name}</option>)}</select></label><label>Rückzahlung CHF<input type="number" min="0.01" step="0.05" required value={creditorAmount} onChange={(event) => setCreditorAmount(event.target.value)} /></label><button className="button button-primary" type="submit">Rückzahlung erfassen</button></form>
          </section>
        </section>

        <section className="budget-panel">
          <div className="budget-panel-heading"><div><p className="panel-kicker">Experimentell</p><h2>Beleg scannen</h2><p className="budget-panel-copy">Ein Entwurf wird nie automatisch als Ausgabe gespeichert. Erst die explizite Bestätigung erzeugt eine Buchung.</p></div></div>
          <div className="budget-receipt-layout"><form className="budget-form" onSubmit={(event) => void createReceiptDraft(event)}><label><span>Belegdatei oder OCR-Textdatei</span><input type="file" accept=".txt,text/plain,image/*,application/pdf" onChange={(event) => void readReceiptFile(event)} /></label><label className="budget-form-wide"><span>Erkannter Text</span><textarea required rows={8} value={receiptText} onChange={(event) => setReceiptText(event.target.value)} placeholder="Coop\n22.06.2026\nGemüse 6.90\nTotal 34.50" /></label><button className="button button-secondary" type="submit">Entwurf analysieren</button></form>{receipt ? <form className="budget-form budget-receipt-confirm" onSubmit={(event) => void confirmReceipt(event)}><div><strong>{receiptMerchant || "Unbekannter Händler"}</strong><p>{receipt.lines.length} erkannte Positionen · Konfidenz {(receipt.ocrConfidence * 100).toFixed(0)} %</p></div><ul>{receipt.lines.slice(0, 8).map((line) => <li key={line.id}>{line.name}{line.totalPriceRappen != null ? ` · ${money(line.totalPriceRappen)}` : ""}</li>)}</ul><label><span>Datum</span><input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label><label><span>Händler</span><input value={receiptMerchant} onChange={(event) => setReceiptMerchant(event.target.value)} /></label><label><span>Gesamtbetrag CHF</span><input type="number" min="0.01" step="0.05" required value={receiptAmount} onChange={(event) => setReceiptAmount(event.target.value)} /></label><label><span>Budgetkategorie</span><select required value={receiptCategoryId} onChange={(event) => setReceiptCategoryId(event.target.value)}><option value="">Auswählen</option>{expenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><button className="button button-primary" type="submit">Geprüften Beleg speichern</button></form> : <Empty>Text einfügen oder eine Textdatei wählen, um einen prüfbaren Belegentwurf zu erzeugen.</Empty>}</div>
        </section>
      </>}
      {message ? <div className="toast">{message}</div> : null}
    </div>
  );
}
