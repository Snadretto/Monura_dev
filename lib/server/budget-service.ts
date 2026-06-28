import { ValidationError } from "@/lib/server/errors";
import {
  type DatabaseConnection,
  type DatabaseExecutor,
  type DatabaseRow,
  getDatabasePool,
  queryDatabase,
  withTransaction
} from "@/lib/server/db";
import type {
  BudgetCategory,
  BudgetCategoryKind,
  BudgetCategorySummary,
  BudgetCreditor,
  BudgetDashboard,
  BudgetFrequency,
  BudgetGoal,
  BudgetItem,
  BudgetPeriod,
  BudgetReceipt,
  BudgetReceiptLineItem,
  BudgetScenario,
  BudgetTransaction,
  BudgetTransactionSource,
  BudgetTransactionStatus
} from "@/lib/types";

const CURRENCY = "CHF" as const;
const MAX_TEXT_LENGTH = 240;
const CATEGORY_KINDS: BudgetCategoryKind[] = ["income", "expense", "saving", "liability"];
const FREQUENCIES: BudgetFrequency[] = ["monthly", "yearly", "semiannual", "quarterly", "one_time"];
const TRANSACTION_STATUSES: BudgetTransactionStatus[] = ["planned", "paid", "cancelled"];
const TRANSACTION_SOURCES: BudgetTransactionSource[] = ["manual", "recurring", "receipt_ocr", "import"];

type CategoryPayload = {
  name: string;
  parent_id: number | null;
  kind: BudgetCategoryKind;
  monthly_budget: number;
  yearly_budget: number;
  target_monthly_budget: number;
  target_yearly_budget: number;
  active: boolean;
  sort_order: number;
};

type BudgetItemPayload = {
  name: string;
  category_id: number;
  amount: number;
  frequency: BudgetFrequency;
  due_day: number | null;
  due_month: number | null;
  start_date: string;
  end_date: string | null;
  payment_method: string;
  auto_book: boolean;
  is_active: boolean;
  notes: string;
};

type TransactionPayload = {
  date: string;
  amount: number;
  category_id: number;
  merchant: string;
  payment_method: string;
  source: BudgetTransactionSource;
  description: string;
  notes: string;
  status: BudgetTransactionStatus;
  is_budget_relevant: boolean;
  is_tax_relevant: boolean;
};

type GoalPayload = {
  name: string;
  target_amount: number;
  initial_amount: number;
  target_date: string | null;
  priority: number;
  funding_source: string;
  status: "active" | "paused" | "completed";
  notes: string;
};

type CreditorPayload = {
  name: string;
  creditor_name: string;
  original_amount: number;
  open_amount: number;
  monthly_payment: number | null;
  is_budgeted: boolean;
  start_date: string | null;
  status: "open" | "partial" | "settled";
  notes: string;
};

function timestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function today(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function toRappen(value: unknown, fieldName: string, options: { allowZero?: boolean } = {}): number {
  if (value === null || value === undefined || value === "") {
    throw new ValidationError(`${fieldName} is required.`);
  }
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    throw new ValidationError(`${fieldName} must be a number.`);
  }
  if (amount < 0 || (!options.allowZero && amount === 0)) {
    throw new ValidationError(`${fieldName} must be ${options.allowZero ? "zero or greater" : "greater than zero"}.`);
  }
  return Math.round(amount * 100);
}

function fromRappen(value: unknown): number {
  return Math.round(asNumber(value)) / 100;
}

function cleanText(
  value: unknown,
  fieldName: string,
  options: { required?: boolean; maxLength?: number } = {}
): string {
  const text = String(value ?? "").trim();
  if (options.required && !text) {
    throw new ValidationError(`${fieldName} is required.`);
  }
  const maxLength = options.maxLength ?? MAX_TEXT_LENGTH;
  if (text.length > maxLength) {
    throw new ValidationError(`${fieldName} must be at most ${maxLength} characters.`);
  }
  return text;
}

function parseBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (value === 1 || value === 0) {
    return Boolean(value);
  }
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no", "off"].includes(normalized)) {
    return false;
  }
  throw new ValidationError(`${fieldName} must be a boolean.`);
}

function parseDate(value: unknown, fieldName: string, required = true): string | null {
  if (value === null || value === undefined || value === "") {
    if (required) {
      throw new ValidationError(`${fieldName} is required.`);
    }
    return null;
  }
  const normalized = String(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (!match) {
    throw new ValidationError(`${fieldName} must use YYYY-MM-DD format.`);
  }
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    parsed.getFullYear() !== Number(match[1]) ||
    parsed.getMonth() !== Number(match[2]) - 1 ||
    parsed.getDate() !== Number(match[3])
  ) {
    throw new ValidationError(`${fieldName} must be a valid date.`);
  }
  return normalized;
}

function parseMonth(value?: string | null): string {
  const fallback = today().slice(0, 7);
  const month = (value || fallback).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new ValidationError("month must use YYYY-MM format.");
  }
  return month;
}

function monthRange(month: string): { start: string; end: string; year: number; monthIndex: number } {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, "0")}`, year, monthIndex };
}

function shiftMonth(month: string, offset: number): string {
  const [yearText, monthText] = month.split("-");
  const shifted = new Date(Number(yearText), Number(monthText) - 1 + offset, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}`;
}

function defaultPeriodStart(month: string): string {
  return `${month}-25`;
}

function previousDate(value: string): string {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function assertAllowed<T extends string>(value: unknown, values: readonly T[], fieldName: string): T {
  const normalized = String(value ?? "").trim() as T;
  if (!values.includes(normalized)) {
    throw new ValidationError(`${fieldName} must be one of: ${values.join(", ")}.`);
  }
  return normalized;
}

function parsePositiveInteger(value: unknown, fieldName: string, minimum = 1, maximum = Number.MAX_SAFE_INTEGER): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ValidationError(`${fieldName} must be an integer between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function requireObject(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("Request body must be a JSON object.");
  }
  return payload as Record<string, unknown>;
}

function rejectUnexpected(payload: Record<string, unknown>, allowed: string[]): void {
  const unexpected = Object.keys(payload).filter((key) => !allowed.includes(key)).sort();
  if (unexpected.length) {
    throw new ValidationError(`Unexpected field(s): ${unexpected.join(", ")}.`);
  }
}

function normalizeCategory(payload: unknown, partial = false): Partial<CategoryPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, [
    "name",
    "parent_id",
    "kind",
    "monthly_budget",
    "yearly_budget",
    "target_monthly_budget",
    "target_yearly_budget",
    "active",
    "sort_order"
  ]);
  const result: Partial<CategoryPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true, maxLength: 80 });
  if (!partial || "parent_id" in input) {
    result.parent_id = input.parent_id === null || input.parent_id === "" ? null : parsePositiveInteger(input.parent_id, "parent_id");
  }
  if (!partial || "kind" in input) result.kind = assertAllowed(input.kind ?? "expense", CATEGORY_KINDS, "kind");
  if (!partial || "monthly_budget" in input) result.monthly_budget = toRappen(input.monthly_budget ?? 0, "monthly_budget", { allowZero: true });
  if (!partial || "yearly_budget" in input) result.yearly_budget = toRappen(input.yearly_budget ?? 0, "yearly_budget", { allowZero: true });
  if (!partial || "target_monthly_budget" in input) result.target_monthly_budget = toRappen(input.target_monthly_budget ?? input.monthly_budget ?? 0, "target_monthly_budget", { allowZero: true });
  if (!partial || "target_yearly_budget" in input) result.target_yearly_budget = toRappen(input.target_yearly_budget ?? input.yearly_budget ?? 0, "target_yearly_budget", { allowZero: true });
  if (!partial || "active" in input) result.active = parseBoolean(input.active ?? true, "active");
  if (!partial || "sort_order" in input) result.sort_order = parsePositiveInteger(input.sort_order ?? 0, "sort_order", 0);
  return result;
}

function normalizeBudgetItem(payload: unknown, partial = false): Partial<BudgetItemPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["name", "category_id", "amount", "frequency", "due_day", "due_month", "start_date", "end_date", "payment_method", "auto_book", "is_active", "notes"]);
  const result: Partial<BudgetItemPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true });
  if (!partial || "category_id" in input) result.category_id = parsePositiveInteger(input.category_id, "category_id");
  if (!partial || "amount" in input) result.amount = toRappen(input.amount, "amount");
  if (!partial || "frequency" in input) result.frequency = assertAllowed(input.frequency ?? "monthly", FREQUENCIES, "frequency");
  if (!partial || "due_day" in input) result.due_day = input.due_day === null || input.due_day === "" ? null : parsePositiveInteger(input.due_day, "due_day", 1, 31);
  if (!partial || "due_month" in input) result.due_month = input.due_month === null || input.due_month === "" ? null : parsePositiveInteger(input.due_month, "due_month", 1, 12);
  if (!partial || "start_date" in input) result.start_date = parseDate(input.start_date, "start_date")!;
  if (!partial || "end_date" in input) result.end_date = parseDate(input.end_date, "end_date", false);
  if (!partial || "payment_method" in input) result.payment_method = cleanText(input.payment_method || "", "payment_method", { maxLength: 50 });
  if (!partial || "auto_book" in input) result.auto_book = parseBoolean(input.auto_book ?? false, "auto_book");
  if (!partial || "is_active" in input) result.is_active = parseBoolean(input.is_active ?? true, "is_active");
  if (!partial || "notes" in input) result.notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  return result;
}

function normalizeTransaction(payload: unknown, partial = false): Partial<TransactionPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["date", "amount", "category_id", "merchant", "payment_method", "source", "description", "notes", "status", "is_budget_relevant", "is_tax_relevant"]);
  const result: Partial<TransactionPayload> = {};
  if (!partial || "date" in input) result.date = parseDate(input.date ?? today(), "date")!;
  if (!partial || "amount" in input) result.amount = toRappen(input.amount, "amount");
  if (!partial || "category_id" in input) result.category_id = parsePositiveInteger(input.category_id, "category_id");
  if (!partial || "merchant" in input) result.merchant = cleanText(input.merchant || "", "merchant");
  if (!partial || "payment_method" in input) result.payment_method = cleanText(input.payment_method || "", "payment_method", { maxLength: 50 });
  if (!partial || "source" in input) result.source = assertAllowed(input.source ?? "manual", TRANSACTION_SOURCES, "source");
  if (!partial || "description" in input) result.description = cleanText(input.description || "", "description", { maxLength: 500 });
  if (!partial || "notes" in input) result.notes = cleanText(input.notes || "", "notes", { maxLength: 1_000 });
  if (!partial || "status" in input) result.status = assertAllowed(input.status ?? "paid", TRANSACTION_STATUSES, "status");
  if (!partial || "is_budget_relevant" in input) result.is_budget_relevant = parseBoolean(input.is_budget_relevant ?? true, "is_budget_relevant");
  if (!partial || "is_tax_relevant" in input) result.is_tax_relevant = parseBoolean(input.is_tax_relevant ?? false, "is_tax_relevant");
  return result;
}

function normalizeGoal(payload: unknown, partial = false): Partial<GoalPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["name", "target_amount", "initial_amount", "target_date", "priority", "funding_source", "status", "notes"]);
  const result: Partial<GoalPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true });
  if (!partial || "target_amount" in input) result.target_amount = toRappen(input.target_amount, "target_amount");
  if (!partial || "initial_amount" in input) result.initial_amount = toRappen(input.initial_amount ?? 0, "initial_amount", { allowZero: true });
  if (!partial || "target_date" in input) result.target_date = parseDate(input.target_date, "target_date", false);
  if (!partial || "priority" in input) result.priority = parsePositiveInteger(input.priority ?? 3, "priority", 1, 5);
  if (!partial || "funding_source" in input) result.funding_source = cleanText(input.funding_source || "", "funding_source", { maxLength: 100 });
  if (!partial || "status" in input) result.status = assertAllowed(input.status ?? "active", ["active", "paused", "completed"] as const, "status");
  if (!partial || "notes" in input) result.notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  return result;
}

function normalizeCreditor(payload: unknown, partial = false): Partial<CreditorPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["name", "creditor_name", "original_amount", "open_amount", "monthly_payment", "is_budgeted", "start_date", "status", "notes"]);
  const result: Partial<CreditorPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true });
  if (!partial || "creditor_name" in input) result.creditor_name = cleanText(input.creditor_name || "", "creditor_name");
  if (!partial || "original_amount" in input) result.original_amount = toRappen(input.original_amount, "original_amount", { allowZero: true });
  if (!partial || "open_amount" in input) result.open_amount = toRappen(input.open_amount, "open_amount", { allowZero: true });
  if (!partial || "monthly_payment" in input) result.monthly_payment = input.monthly_payment === null || input.monthly_payment === "" ? null : toRappen(input.monthly_payment, "monthly_payment", { allowZero: true });
  if (!partial || "is_budgeted" in input) result.is_budgeted = parseBoolean(input.is_budgeted ?? false, "is_budgeted");
  if (!partial || "start_date" in input) result.start_date = parseDate(input.start_date, "start_date", false);
  if (!partial || "status" in input) result.status = assertAllowed(input.status ?? "open", ["open", "partial", "settled"] as const, "status");
  if (!partial || "notes" in input) result.notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  return result;
}

function rowToCategory(row: DatabaseRow): BudgetCategory {
  return {
    id: asNumber(row.id),
    name: String(row.name),
    parentId: row.parent_id === null || row.parent_id === undefined ? null : asNumber(row.parent_id),
    kind: String(row.kind) as BudgetCategoryKind,
    monthlyBudgetRappen: asNumber(row.monthly_budget_rappen),
    yearlyBudgetRappen: asNumber(row.yearly_budget_rappen),
    active: isBoolean(row.active),
    sortOrder: asNumber(row.sort_order),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function rowToBudgetItem(row: DatabaseRow): BudgetItem {
  return {
    id: asNumber(row.id), name: String(row.name), categoryId: asNumber(row.category_id),
    categoryName: String(row.category_name), categoryKind: String(row.category_kind) as BudgetCategoryKind,
    amountRappen: asNumber(row.amount_rappen),
    frequency: String(row.frequency) as BudgetFrequency, dueDay: row.due_day == null ? null : asNumber(row.due_day),
    dueMonth: row.due_month == null ? null : asNumber(row.due_month), startDate: String(row.start_date),
    endDate: row.end_date == null ? null : String(row.end_date), paymentMethod: String(row.payment_method),
    autoBook: isBoolean(row.auto_book), isActive: isBoolean(row.is_active), notes: String(row.notes),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function rowToTransaction(row: DatabaseRow): BudgetTransaction {
  return {
    id: asNumber(row.id), occurredOn: String(row.occurred_on), amountRappen: asNumber(row.amount_rappen),
    categoryId: asNumber(row.category_id), categoryName: String(row.category_name),
    categoryKind: String(row.category_kind) as BudgetCategoryKind,
    budgetItemId: row.budget_item_id == null ? null : asNumber(row.budget_item_id), merchant: String(row.merchant),
    paymentMethod: String(row.payment_method), source: String(row.source) as BudgetTransactionSource,
    description: String(row.description), notes: String(row.notes), status: String(row.status) as BudgetTransactionStatus,
    isBudgetRelevant: isBoolean(row.is_budget_relevant), isTaxRelevant: isBoolean(row.is_tax_relevant),
    receiptId: row.receipt_id == null ? null : asNumber(row.receipt_id), createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function rowToGoal(row: DatabaseRow): BudgetGoal {
  return {
    id: asNumber(row.id), name: String(row.name), targetRappen: asNumber(row.target_rappen),
    initialRappen: asNumber(row.initial_rappen), currentRappen: asNumber(row.current_rappen ?? row.initial_rappen),
    targetDate: row.target_date == null ? null : String(row.target_date), priority: asNumber(row.priority),
    fundingSource: String(row.funding_source), status: String(row.status) as BudgetGoal["status"], notes: String(row.notes),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function rowToCreditor(row: DatabaseRow): BudgetCreditor {
  return {
    id: asNumber(row.id), name: String(row.name), creditorName: String(row.creditor_name),
    originalRappen: asNumber(row.original_rappen), openRappen: asNumber(row.open_rappen),
    monthlyPaymentRappen: row.monthly_payment_rappen == null ? null : asNumber(row.monthly_payment_rappen),
    isBudgeted: isBoolean(row.is_budgeted), startDate: row.start_date == null ? null : String(row.start_date),
    status: String(row.status) as BudgetCreditor["status"], notes: String(row.notes),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function rowToReceiptLine(row: DatabaseRow): BudgetReceiptLineItem {
  return {
    id: asNumber(row.id), receiptId: asNumber(row.receipt_id), rawText: String(row.raw_text), name: String(row.name),
    quantity: row.quantity == null ? null : asNumber(row.quantity), unitPriceRappen: row.unit_price_rappen == null ? null : asNumber(row.unit_price_rappen),
    totalPriceRappen: row.total_price_rappen == null ? null : asNumber(row.total_price_rappen),
    suggestedCategoryId: row.suggested_category_id == null ? null : asNumber(row.suggested_category_id),
    confirmedCategoryId: row.confirmed_category_id == null ? null : asNumber(row.confirmed_category_id),
    confidence: asNumber(row.confidence), isFood: isBoolean(row.is_food), isHousehold: isBoolean(row.is_household),
    isHealth: isBoolean(row.is_health), notes: String(row.notes)
  };
}

async function categoryExists(connection: DatabaseExecutor, categoryId: number): Promise<void> {
  const result = await connection.query("SELECT id FROM budget_categories WHERE id = $1", [categoryId]);
  if (!result.rows[0]) throw new ValidationError("category_id must reference an existing category.");
}

async function findCategoryId(connection: DatabaseExecutor, name: string): Promise<number> {
  const result = await connection.query<{ id: number }>("SELECT id FROM budget_categories WHERE LOWER(name) = LOWER($1)", [name]);
  const row = result.rows[0];
  if (!row) throw new Error(`Budget seed category '${name}' is missing.`);
  return asNumber(row.id);
}

async function insertSeedCategory(
  connection: DatabaseExecutor,
  values: { name: string; parentId: number | null; kind: BudgetCategoryKind; current: number; target: number; sort: number }
): Promise<number> {
  const now = timestamp();
  const inserted = await connection.query(
    `INSERT INTO budget_categories (name, parent_id, kind, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 0, TRUE, $5, $6, $7) RETURNING id`,
    [values.name, values.parentId, values.kind, values.current, values.sort, now, now]
  );
  const categoryId = asNumber(inserted.rows[0]!.id);
  await connection.query(
    `INSERT INTO budget_category_plans (category_id, scenario, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
     VALUES ($1, 'current', $2, 0, $4, $4), ($1, 'target', $3, 0, $4, $4)`,
    [categoryId, values.current, values.target, now]
  );
  return categoryId;
}

async function seedBudgetData(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query("SELECT value FROM budget_settings WHERE key = 'seed_version'");
    if (marker.rows[0]) return;

    const now = timestamp();

    const roots: Array<{ name: string; kind: BudgetCategoryKind; current: number; target: number }> = [
      { name: "Einkommen", kind: "income", current: 720000, target: 720000 },
      { name: "Wohnen", kind: "expense", current: 255940, target: 255940 },
      { name: "Versicherungen & Vorsorge", kind: "expense", current: 137340, target: 147825 },
      { name: "Mobilität", kind: "expense", current: 71140, target: 71140 },
      { name: "Kommunikation & Abos", kind: "expense", current: 19820, target: 15150 },
      { name: "Lebensmittel & Haushalt", kind: "expense", current: 59300, target: 59300 },
      { name: "Essen auswärts & Freizeit", kind: "expense", current: 25000, target: 25000 },
      { name: "Persönliches & Gesundheit", kind: "expense", current: 23000, target: 23000 },
      { name: "Steuern", kind: "saving", current: 100000, target: 100000 },
      { name: "Sparen & Rücklagen", kind: "saving", current: 25000, target: 25000 },
      { name: "Jahresziele", kind: "saving", current: 0, target: 0 },
      { name: "Kreditoren", kind: "liability", current: 0, target: 0 }
    ];
    const rootIds = new Map<string, number>();
    for (const [index, root] of roots.entries()) {
      rootIds.set(root.name, await insertSeedCategory(connection, { ...root, parentId: null, sort: index * 10 }));
    }

    const subcategories: Record<string, string[]> = {
      "Einkommen": ["Sicherer Monatslohn", "Pikettdienst", "Wochenend- und Nachtarbeit", "13. Monatslohn", "Feuerwehrgeld"],
      "Wohnen": ["Miete inkl. Nebenkosten", "Strom", "Internet", "TV", "Serafe", "Parkplatz"],
      "Versicherungen & Vorsorge": ["KVG Grundversicherung", "ZVG Zusatzversicherung", "Franchise Gesundheitskosten", "Hausratversicherung", "Rechtsschutzversicherung", "Auto-Versicherung", "Motorrad-Versicherung", "Säule 3a", "Säule 3b"],
      "Mobilität": ["Auto Leasing", "Benzin", "Service Auto", "Service Motorrad", "Reifen", "Autobahnvignette", "Motorfahrzeugsteuer Auto", "Motorfahrzeugsteuer Motorrad", "Halbtax", "Parkgebühren extern", "Waschanlage / Pflege"],
      "Kommunikation & Abos": ["Handy-Abo", "Streaming-Abos", "Microsoft 365 Family", "Fitnessstudio", "Vereinsbeiträge", "Bank- und Kreditkartengebühren"],
      "Lebensmittel & Haushalt": ["Supermarkt", "SodaStream Gas", "Drogerie", "Putzmittel / Haushalt", "Gemüse & Früchte", "Getränke"],
      "Essen auswärts & Freizeit": ["Kantine", "Auswärts-Mittag", "Freizeit allgemein"],
      "Persönliches & Gesundheit": ["Kleidung / Schuhe", "Coiffeur", "Medikamente", "Spenden"],
      "Steuern": ["Steuer-Rückstellung"],
      "Sparen & Rücklagen": ["Notgroschen"],
      "Jahresziele": ["Ferien", "Geschenke", "Zahnarzt / Brille / Zusatzkosten"],
      "Kreditoren": ["Vater-Darlehen"]
    };
    const subcategoryIds = new Map<string, number>();
    for (const [rootName, names] of Object.entries(subcategories)) {
      const rootId = rootIds.get(rootName)!;
      const rootKind = roots.find((entry) => entry.name === rootName)!.kind;
      for (const [index, name] of names.entries()) {
        const id = await insertSeedCategory(connection, { name, parentId: rootId, kind: rootKind, current: 0, target: 0, sort: index });
        subcategoryIds.set(`${rootName}/${name}`, id);
      }
    }

    const recurring: Array<[string, string, string, number, BudgetFrequency, string, string | null, string]> = [
      ["Einkommen", "Sicherer Monatslohn", "Netto-Lohn", 720000, "monthly", "2026-01-01", null, ""],
      ["Einkommen", "13. Monatslohn", "13. Monatslohn", 720000, "one_time", "2026-12-01", null, ""],
      ["Wohnen", "Miete inkl. Nebenkosten", "Miete inkl. Nebenkosten", 220000, "monthly", "2026-01-01", null, "LSV"],
      ["Wohnen", "Strom", "Strom", 60925, "semiannual", "2026-01-01", null, "Rechnung"],
      ["Wohnen", "Internet", "Internet", 4995, "monthly", "2026-01-01", null, "LSV"],
      ["Wohnen", "TV", "TV", 1000, "monthly", "2026-01-01", null, "LSV"],
      ["Wohnen", "Serafe", "Serafe", 33500, "yearly", "2026-01-01", null, "Rechnung"],
      ["Wohnen", "Parkplatz", "Parkplatz", 17000, "monthly", "2026-01-01", null, "LSV"],
      ["Versicherungen & Vorsorge", "KVG Grundversicherung", "KVG Grundversicherung", 52615, "monthly", "2026-01-01", null, "LSV"],
      ["Versicherungen & Vorsorge", "ZVG Zusatzversicherung", "ZVG Zusatzversicherung", 5950, "monthly", "2026-01-01", null, "LSV"],
      ["Versicherungen & Vorsorge", "Franchise Gesundheitskosten", "Franchise Gesundheitskosten", 30000, "yearly", "2026-01-01", null, "Rücklage"],
      ["Versicherungen & Vorsorge", "Hausratversicherung", "Hausratversicherung", 28410, "yearly", "2026-01-01", null, "Rechnung"],
      ["Versicherungen & Vorsorge", "Rechtsschutzversicherung", "Rechtsschutzversicherung", 23280, "yearly", "2026-01-01", null, "Rechnung"],
      ["Versicherungen & Vorsorge", "Auto-Versicherung", "Auto-Versicherung", 181950, "yearly", "2026-01-01", null, "Rechnung"],
      ["Versicherungen & Vorsorge", "Motorrad-Versicherung", "Motorrad-Versicherung", 81660, "yearly", "2026-01-01", null, "Rechnung"],
      ["Versicherungen & Vorsorge", "Säule 3a", "Säule 3a aktuell", 25000, "monthly", "2026-01-01", "2026-07-31", "LSV"],
      ["Versicherungen & Vorsorge", "Säule 3a", "Säule 3a Zielbetrag", 60485, "monthly", "2026-08-01", null, "LSV"],
      ["Versicherungen & Vorsorge", "Säule 3b", "Säule 3b", 25000, "monthly", "2026-01-01", "2026-10-31", "LSV"],
      ["Mobilität", "Auto Leasing", "Auto Leasing", 39345, "monthly", "2026-01-01", null, "LSV"],
      ["Mobilität", "Benzin", "Benzin", 6500, "monthly", "2026-01-01", null, "Debitkarte"],
      ["Mobilität", "Service Auto", "Service Auto", 100000, "yearly", "2026-01-01", null, "Rücklage"],
      ["Mobilität", "Service Motorrad", "Service Motorrad", 50000, "yearly", "2026-01-01", null, "Rücklage"],
      ["Mobilität", "Reifen", "Reifen", 50000, "yearly", "2026-01-01", null, "Rücklage"],
      ["Mobilität", "Autobahnvignette", "Autobahnvignette", 8000, "yearly", "2026-01-01", null, "Rechnung"],
      ["Mobilität", "Motorfahrzeugsteuer Auto", "Motorfahrzeugsteuer Auto", 27300, "yearly", "2026-01-01", null, "Rechnung"],
      ["Mobilität", "Motorfahrzeugsteuer Motorrad", "Motorfahrzeugsteuer Motorrad", 10100, "yearly", "2026-01-01", null, "Rechnung"],
      ["Mobilität", "Halbtax", "Halbtax", 16000, "yearly", "2026-01-01", null, "Rechnung"],
      ["Mobilität", "Parkgebühren extern", "Parkgebühren extern", 1500, "monthly", "2026-01-01", null, "Twint"],
      ["Mobilität", "Waschanlage / Pflege", "Waschanlage / Pflege", 2000, "monthly", "2026-01-01", null, "Debitkarte"],
      ["Kommunikation & Abos", "Handy-Abo", "Handy-Abo", 3250, "monthly", "2026-01-01", null, "LSV"],
      ["Kommunikation & Abos", "Streaming-Abos", "Streaming-Abos", 3500, "monthly", "2026-01-01", "2026-07-31", "Kreditkarte"],
      ["Kommunikation & Abos", "Microsoft 365 Family", "Microsoft 365 Family", 1170, "monthly", "2026-01-01", null, "Kreditkarte"],
      ["Kommunikation & Abos", "Fitnessstudio", "Fitnessstudio", 9900, "monthly", "2026-01-01", null, "LSV"],
      ["Kommunikation & Abos", "Vereinsbeiträge", "Vereinsbeiträge", 500, "monthly", "2026-01-01", null, "LSV"],
      ["Kommunikation & Abos", "Bank- und Kreditkartengebühren", "Bank- und Kreditkartengebühren", 1500, "monthly", "2026-01-01", null, "Kreditkarte"],
      ["Steuern", "Steuer-Rückstellung", "Steuer-Rückstellung", 100000, "monthly", "2026-01-01", null, "Rücklage"],
      ["Sparen & Rücklagen", "Notgroschen", "Notgroschen-Sparrate", 25000, "monthly", "2026-01-01", null, "Rücklage"]
    ];
    for (const [root, sub, name, amount, frequency, startDate, endDate, paymentMethod] of recurring) {
      await connection.query(
        `INSERT INTO budget_items (name, category_id, amount_rappen, frequency, due_day, due_month, start_date, end_date, payment_method, is_active, notes, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 1, NULL, $5, $6, $7, TRUE, '', $8, $8)`,
        [name, subcategoryIds.get(`${root}/${sub}`)!, amount, frequency, startDate, endDate, paymentMethod, now]
      );
    }
    const goals: Array<[string, number, number, string, number, string]> = [
      ["Notgroschen", 2_000_000, 100_000, "Variable Einkünfte", 1, ""],
      ["Ferien Minimum", 200_000, 0, "13. Monatslohn", 2, ""],
      ["Ferien Wunsch", 500_000, 0, "13. Monatslohn", 3, ""],
      ["Geschenke", 40_000, 0, "13. Monatslohn", 3, ""],
      ["Zahnarzt / Brille / Zusatzkosten", 40_000, 0, "13. Monatslohn", 2, ""]
    ];
    for (const [name, target, initial, fundingSource, priority, notes] of goals) {
      await connection.query(
        `INSERT INTO budget_goals (name, target_rappen, initial_rappen, target_date, priority, funding_source, status, notes, created_at, updated_at)
         VALUES ($1, $2, $3, NULL, $4, $5, 'active', $6, $7, $7)`,
        [name, target, initial, priority, fundingSource, notes, now]
      );
    }
    await connection.query(
      `INSERT INTO budget_creditors (name, creditor_name, original_rappen, open_rappen, monthly_payment_rappen, is_budgeted, start_date, status, notes, created_at, updated_at)
       VALUES ('Vater-Darlehen', 'Vater', 500000, 500000, 0, FALSE, NULL, 'open', 'Ohne geplante monatliche Rückzahlung.', $1, $1)`,
      [now]
    );
    await connection.query(
      "INSERT INTO budget_settings (key, value, created_at, updated_at) VALUES ('seed_version', '1', $1, $1)",
      [now]
    );
  });
}

const budgetReadyPromises = new WeakMap<object, Promise<void>>();

async function ensureBudgetReady(): Promise<void> {
  const pool = getDatabasePool();
  const existing = budgetReadyPromises.get(pool);
  if (existing) {
    await existing;
    return;
  }

  const initialization = (async () => {
    await seedBudgetData();
    await migrateBudgetRulesV2();
  })().catch((error) => {
    budgetReadyPromises.delete(pool);
    throw error;
  });
  budgetReadyPromises.set(pool, initialization);
  await initialization;
}

async function migrateBudgetRulesV2(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query(
      "SELECT value FROM budget_settings WHERE key = 'budget_rules_version'"
    );
    if (marker.rows[0] && Number(marker.rows[0].value) >= 2) {
      return;
    }

    await connection.query(
      `UPDATE budget_items
       SET auto_book = TRUE
       WHERE category_id IN (
         SELECT id FROM budget_categories WHERE kind <> 'income'
       )`
    );
    const now = timestamp();
    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_rules_version', '2', $1, $1)
       ON CONFLICT (key) DO UPDATE SET value = '2', updated_at = $1`,
      [now]
    );
  });
}

function isDueInMonth(item: BudgetItem, month: string): boolean {
  const range = monthRange(month);
  if (!item.isActive || item.startDate > range.end || (item.endDate && item.endDate < range.start)) return false;
  const start = new Date(`${item.startDate}T00:00:00`);
  const difference = (range.year - start.getFullYear()) * 12 + (range.monthIndex - start.getMonth());
  if (difference < 0) return false;
  if (item.frequency === "monthly") return true;
  if (item.frequency === "quarterly") return difference % 3 === 0;
  if (item.frequency === "semiannual") return difference % 6 === 0;
  if (item.frequency === "yearly") return difference % 12 === 0;
  return item.startDate.slice(0, 7) === month;
}

function dueDate(item: BudgetItem, month: string): string {
  const range = monthRange(month);
  const day = Math.min(item.dueDay || Number(item.startDate.slice(8, 10)), Number(range.end.slice(8, 10)));
  return `${month}-${String(day).padStart(2, "0")}`;
}

export async function getBudgetPeriod(monthValue?: string | null): Promise<BudgetPeriod> {
  await ensureBudgetReady();
  const month = parseMonth(monthValue);
  const nextMonth = shiftMonth(month, 1);
  const result = await queryDatabase<{ month_key: string; start_date: string }>(
    "SELECT month_key, start_date FROM budget_periods WHERE month_key IN ($1, $2)",
    [month, nextMonth]
  );
  const starts = new Map(
    result.rows.map((row) => [String(row.month_key), String(row.start_date)])
  );
  const startDate = starts.get(month) || defaultPeriodStart(month);
  const nextStartDate = starts.get(nextMonth) || defaultPeriodStart(nextMonth);
  return {
    month,
    startDate,
    endDate: previousDate(nextStartDate)
  };
}

export async function updateBudgetPeriod(
  monthValue: string | null | undefined,
  payload: unknown
): Promise<BudgetPeriod> {
  await ensureBudgetReady();
  const month = parseMonth(monthValue);
  const input = requireObject(payload);
  rejectUnexpected(input, ["start_date"]);
  const startDate = parseDate(input.start_date, "start_date")!;
  if (!startDate.startsWith(`${month}-`)) {
    throw new ValidationError("start_date must be inside the selected budget month.");
  }
  const now = timestamp();
  await queryDatabase(
    `INSERT INTO budget_periods (month_key, start_date, created_at, updated_at)
     VALUES ($1, $2, $3, $3)
     ON CONFLICT (month_key)
     DO UPDATE SET start_date = $2, updated_at = $3`,
    [month, startDate, now]
  );
  return getBudgetPeriod(month);
}

async function ensureBudgetPeriodTransactions(period: BudgetPeriod): Promise<void> {
  const calendarMonths = new Set([
    period.startDate.slice(0, 7),
    period.endDate.slice(0, 7)
  ]);
  for (const calendarMonth of calendarMonths) {
    await ensureBudgetMonth(calendarMonth);
  }
}

export async function fetchBudgetCategories(): Promise<BudgetCategory[]> {
  await ensureBudgetReady();
  const result = await queryDatabase("SELECT * FROM budget_categories ORDER BY parent_id NULLS FIRST, sort_order ASC, LOWER(name) ASC");
  return result.rows.map(rowToCategory);
}

export async function createBudgetCategory(payload: unknown): Promise<BudgetCategory> {
  await ensureBudgetReady();
  const category = normalizeCategory(payload) as CategoryPayload;
  const now = timestamp();
  return withTransaction(async (connection) => {
    if (category.parent_id) await categoryExists(connection, category.parent_id);
    const created = await connection.query(
      `INSERT INTO budget_categories (name, parent_id, kind, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING *`,
      [category.name, category.parent_id, category.kind, category.monthly_budget, category.yearly_budget, category.active, category.sort_order, now]
    );
    const row = created.rows[0]!;
    await connection.query(
      `INSERT INTO budget_category_plans (category_id, scenario, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
       VALUES ($1, 'current', $2, $3, $5, $5), ($1, 'target', $4, $3, $5, $5)`,
      [row.id, category.monthly_budget, category.yearly_budget, category.target_monthly_budget, now]
    );
    return rowToCategory(row);
  });
}

export async function updateBudgetCategory(categoryId: number, payload: unknown): Promise<BudgetCategory | null> {
  await ensureBudgetReady();
  const updates = normalizeCategory(payload, true);
  const fields = Object.keys(updates).filter((key) => !["target_monthly_budget", "target_yearly_budget"].includes(key));
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  return withTransaction(async (connection) => {
    if (updates.parent_id) {
      if (updates.parent_id === categoryId) throw new ValidationError("A category cannot be its own parent.");
      await categoryExists(connection, updates.parent_id);
    }
    const now = timestamp();
    if (fields.length) {
      const columnMap: Record<string, string> = { monthly_budget: "monthly_budget_rappen", yearly_budget: "yearly_budget_rappen" };
      const assignments = fields.map((key, index) => `${columnMap[key] || key} = $${index + 1}`).join(", ");
      const values = fields.map((key) => updates[key as keyof typeof updates]);
      await connection.query(`UPDATE budget_categories SET ${assignments}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2}`, [...values, now, categoryId]);
    }
    if (updates.monthly_budget !== undefined || updates.yearly_budget !== undefined) {
      await connection.query(
        `UPDATE budget_category_plans SET monthly_budget_rappen = COALESCE($1, monthly_budget_rappen), yearly_budget_rappen = COALESCE($2, yearly_budget_rappen), updated_at = $3 WHERE category_id = $4 AND scenario = 'current'`,
        [updates.monthly_budget ?? null, updates.yearly_budget ?? null, now, categoryId]
      );
    }
    if (updates.target_monthly_budget !== undefined || updates.target_yearly_budget !== undefined) {
      await connection.query(
        `UPDATE budget_category_plans SET monthly_budget_rappen = COALESCE($1, monthly_budget_rappen), yearly_budget_rappen = COALESCE($2, yearly_budget_rappen), updated_at = $3 WHERE category_id = $4 AND scenario = 'target'`,
        [updates.target_monthly_budget ?? null, updates.target_yearly_budget ?? null, now, categoryId]
      );
    }
    const result = await connection.query("SELECT * FROM budget_categories WHERE id = $1", [categoryId]);
    return result.rows[0] ? rowToCategory(result.rows[0]) : null;
  });
}

export async function deleteBudgetCategory(categoryId: number): Promise<boolean> {
  await ensureBudgetReady();
  return withTransaction(async (connection) => {
    const children = await connection.query("SELECT id FROM budget_categories WHERE parent_id = $1 LIMIT 1", [categoryId]);
    const transactions = await connection.query("SELECT id FROM budget_transactions WHERE category_id = $1 LIMIT 1", [categoryId]);
    const items = await connection.query("SELECT id FROM budget_items WHERE category_id = $1 LIMIT 1", [categoryId]);
    if (children.rows[0] || transactions.rows[0] || items.rows[0]) throw new ValidationError("Category is in use and cannot be deleted.");
    const deleted = await connection.query("DELETE FROM budget_categories WHERE id = $1", [categoryId]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function fetchBudgetItems(): Promise<BudgetItem[]> {
  await ensureBudgetReady();
  const result = await queryDatabase(
    `SELECT i.*, c.name AS category_name, c.kind AS category_kind
     FROM budget_items i
     JOIN budget_categories c ON c.id = i.category_id
     ORDER BY i.is_active DESC, i.start_date ASC, LOWER(i.name) ASC`
  );
  return result.rows.map(rowToBudgetItem);
}

export async function createBudgetItem(payload: unknown): Promise<BudgetItem> {
  await ensureBudgetReady();
  const item = normalizeBudgetItem(payload) as BudgetItemPayload;
  if (item.end_date && item.end_date < item.start_date) throw new ValidationError("end_date must be on or after start_date.");
  const now = timestamp();
  return withTransaction(async (connection) => {
    await categoryExists(connection, item.category_id);
    const created = await connection.query(
      `INSERT INTO budget_items (name, category_id, amount_rappen, frequency, due_day, due_month, start_date, end_date, payment_method, auto_book, is_active, notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13) RETURNING *`,
      [item.name, item.category_id, item.amount, item.frequency, item.due_day, item.due_month, item.start_date, item.end_date, item.payment_method, item.auto_book, item.is_active, item.notes, now]
    );
    const row = created.rows[0]!;
    const category = await connection.query("SELECT name, kind FROM budget_categories WHERE id = $1", [item.category_id]);
    return rowToBudgetItem({
      ...row,
      category_name: category.rows[0]!.name,
      category_kind: category.rows[0]!.kind
    });
  });
}

export async function updateBudgetItem(itemId: number, payload: unknown): Promise<BudgetItem | null> {
  await ensureBudgetReady();
  const updates = normalizeBudgetItem(payload, true);
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  return withTransaction(async (connection) => {
    if (updates.category_id) await categoryExists(connection, updates.category_id);
    const existing = await connection.query("SELECT * FROM budget_items WHERE id = $1", [itemId]);
    if (!existing.rows[0]) return null;
    const mergedStart = updates.start_date ?? String(existing.rows[0].start_date);
    const mergedEnd = updates.end_date === undefined ? (existing.rows[0].end_date == null ? null : String(existing.rows[0].end_date)) : updates.end_date;
    if (mergedEnd && mergedEnd < mergedStart) throw new ValidationError("end_date must be on or after start_date.");
    const columnMap: Record<string, string> = { amount: "amount_rappen" };
    const columns = Object.keys(updates).map((key) => columnMap[key] || key);
    const values = Object.keys(updates).map((key) => updates[key as keyof typeof updates]);
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`).join(", ");
    const now = timestamp();
    await connection.query(`UPDATE budget_items SET ${assignments}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2}`, [...values, now, itemId]);
    const result = await connection.query(
      `SELECT i.*, c.name AS category_name, c.kind AS category_kind
       FROM budget_items i
       JOIN budget_categories c ON c.id = i.category_id
       WHERE i.id = $1`,
      [itemId]
    );
    return result.rows[0] ? rowToBudgetItem(result.rows[0]) : null;
  });
}

export async function deleteBudgetItem(itemId: number): Promise<boolean> {
  await ensureBudgetReady();
  const result = await queryDatabase("DELETE FROM budget_items WHERE id = $1", [itemId]);
  return (result.rowCount || 0) > 0;
}

export async function ensureBudgetMonth(monthValue?: string | null): Promise<void> {
  await ensureBudgetReady();
  const month = parseMonth(monthValue);
  const items = await fetchBudgetItems();
  await withTransaction(async (connection) => {
    for (const item of items.filter((entry) => isDueInMonth(entry, month))) {
      const occurrenceDate = dueDate(item, month);
      const generatedStatus: BudgetTransactionStatus =
        item.autoBook && occurrenceDate <= today() ? "paid" : "planned";
      const now = timestamp();
      const occurrenceKey = `${item.id}:${month}`;
      const existing = await connection.query<{ id: number; status: string }>(
        "SELECT id, status FROM budget_transactions WHERE occurrence_key = $1",
        [occurrenceKey]
      );

      if (existing.rows[0]) {
        if (existing.rows[0].status === "planned") {
          await connection.query(
            `UPDATE budget_transactions
             SET occurred_on = $1,
                 amount_rappen = $2,
                 category_id = $3,
                 merchant = $4,
                 payment_method = $5,
                 description = $4,
                 status = $6,
                 updated_at = $7
             WHERE id = $8`,
            [
              occurrenceDate,
              item.amountRappen,
              item.categoryId,
              item.name,
              item.paymentMethod,
              generatedStatus,
              now,
              existing.rows[0].id
            ]
          );
        }
        continue;
      }

      await connection.query(
        `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, budget_item_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, receipt_id, occurrence_key, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'recurring', $5, '', $7, TRUE, FALSE, NULL, $8, $9, $9)`,
        [
          occurrenceDate,
          item.amountRappen,
          item.categoryId,
          item.id,
          item.name,
          item.paymentMethod,
          generatedStatus,
          occurrenceKey,
          now
        ]
      );
    }
  });
}

export async function fetchBudgetTransactions(options: { month?: string | null; status?: BudgetTransactionStatus | null } = {}): Promise<BudgetTransaction[]> {
  await ensureBudgetReady();
  const month = options.month ? parseMonth(options.month) : null;
  const period = month ? await getBudgetPeriod(month) : null;
  if (period) await ensureBudgetPeriodTransactions(period);
  const clauses: string[] = [];
  const parameters: unknown[] = [];
  if (period) {
    clauses.push(`t.occurred_on >= $${parameters.length + 1} AND t.occurred_on <= $${parameters.length + 2}`);
    parameters.push(period.startDate, period.endDate);
  }
  if (options.status) {
    clauses.push(`t.status = $${parameters.length + 1}`);
    parameters.push(options.status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const result = await queryDatabase(
    `SELECT t.*, c.name AS category_name, c.kind AS category_kind FROM budget_transactions t JOIN budget_categories c ON c.id = t.category_id ${where} ORDER BY t.occurred_on DESC, t.id DESC`,
    parameters
  );
  return result.rows.map(rowToTransaction);
}

export async function createBudgetTransaction(payload: unknown): Promise<BudgetTransaction> {
  await ensureBudgetReady();
  const transaction = normalizeTransaction(payload) as TransactionPayload;
  const now = timestamp();
  return withTransaction(async (connection) => {
    await categoryExists(connection, transaction.category_id);
    const created = await connection.query(
      `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, budget_item_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, receipt_id, occurrence_key, created_at, updated_at)
       VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10, $11, NULL, NULL, $12, $12) RETURNING *`,
      [transaction.date, transaction.amount, transaction.category_id, transaction.merchant, transaction.payment_method, transaction.source, transaction.description, transaction.notes, transaction.status, transaction.is_budget_relevant, transaction.is_tax_relevant, now]
    );
    const category = await connection.query("SELECT name, kind FROM budget_categories WHERE id = $1", [transaction.category_id]);
    return rowToTransaction({ ...created.rows[0]!, category_name: category.rows[0]!.name, category_kind: category.rows[0]!.kind });
  });
}

export async function updateBudgetTransaction(transactionId: number, payload: unknown): Promise<BudgetTransaction | null> {
  await ensureBudgetReady();
  const updates = normalizeTransaction(payload, true);
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  return withTransaction(async (connection) => {
    if (updates.category_id) await categoryExists(connection, updates.category_id);
    const columnMap: Record<string, string> = { date: "occurred_on", amount: "amount_rappen" };
    const columns = Object.keys(updates).map((key) => columnMap[key] || key);
    const values = Object.keys(updates).map((key) => updates[key as keyof typeof updates]);
    const now = timestamp();
    const updated = await connection.query(`UPDATE budget_transactions SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(", ")}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2} RETURNING *`, [...values, now, transactionId]);
    if (!updated.rows[0]) return null;
    const category = await connection.query("SELECT name, kind FROM budget_categories WHERE id = $1", [updated.rows[0].category_id]);
    return rowToTransaction({ ...updated.rows[0], category_name: category.rows[0]!.name, category_kind: category.rows[0]!.kind });
  });
}

export async function deleteBudgetTransaction(transactionId: number): Promise<boolean> {
  await ensureBudgetReady();
  return withTransaction(async (connection) => {
    const transactionResult = await connection.query(
      "SELECT id, receipt_id FROM budget_transactions WHERE id = $1",
      [transactionId]
    );
    const transaction = transactionResult.rows[0];
    if (!transaction) return false;

    const creditorPaymentResult = await connection.query(
      `SELECT p.id, p.creditor_id, p.amount_rappen, c.original_rappen, c.open_rappen
       FROM budget_creditor_payments p
       JOIN budget_creditors c ON c.id = p.creditor_id
       WHERE p.transaction_id = $1`,
      [transactionId]
    );
    const creditorPayment = creditorPaymentResult.rows[0];
    if (creditorPayment) {
      const restoredOpen = Math.min(
        asNumber(creditorPayment.original_rappen),
        asNumber(creditorPayment.open_rappen) + asNumber(creditorPayment.amount_rappen)
      );
      const restoredStatus =
        restoredOpen >= asNumber(creditorPayment.original_rappen) ? "open" : "partial";
      await connection.query("DELETE FROM budget_creditor_payments WHERE id = $1", [
        creditorPayment.id
      ]);
      await connection.query(
        `UPDATE budget_creditors
         SET open_rappen = $1, status = $2, updated_at = $3
         WHERE id = $4`,
        [restoredOpen, restoredStatus, timestamp(), creditorPayment.creditor_id]
      );
    }

    if (transaction.receipt_id != null) {
      await connection.query(
        `UPDATE budget_receipts
         SET status = 'parsed', transaction_id = NULL, updated_at = $1
         WHERE id = $2`,
        [timestamp(), transaction.receipt_id]
      );
    }

    const deleted = await connection.query("DELETE FROM budget_transactions WHERE id = $1", [
      transactionId
    ]);
    return (deleted.rowCount || 0) > 0;
  });
}

export async function fetchBudgetGoals(): Promise<BudgetGoal[]> {
  await ensureBudgetReady();
  const [goals, contributions] = await Promise.all([
    queryDatabase("SELECT * FROM budget_goals ORDER BY priority ASC, LOWER(name) ASC"),
    queryDatabase("SELECT goal_id, amount_rappen FROM budget_goal_contributions")
  ]);
  const contributionTotals = new Map<number, number>();
  for (const contribution of contributions.rows) {
    const goalId = asNumber(contribution.goal_id);
    contributionTotals.set(goalId, (contributionTotals.get(goalId) || 0) + asNumber(contribution.amount_rappen));
  }
  return goals.rows.map((row) => rowToGoal({
    ...row,
    current_rappen: asNumber(row.initial_rappen) + (contributionTotals.get(asNumber(row.id)) || 0)
  }));
}

export async function createBudgetGoal(payload: unknown): Promise<BudgetGoal> {
  await ensureBudgetReady();
  const goal = normalizeGoal(payload) as GoalPayload;
  const now = timestamp();
  const result = await queryDatabase(
    `INSERT INTO budget_goals (name, target_rappen, initial_rappen, target_date, priority, funding_source, status, notes, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING *`,
    [goal.name, goal.target_amount, goal.initial_amount, goal.target_date, goal.priority, goal.funding_source, goal.status, goal.notes, now]
  );
  return rowToGoal({ ...result.rows[0]!, current_rappen: result.rows[0]!.initial_rappen });
}

export async function updateBudgetGoal(goalId: number, payload: unknown): Promise<BudgetGoal | null> {
  await ensureBudgetReady();
  const updates = normalizeGoal(payload, true);
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  const columnMap: Record<string, string> = { target_amount: "target_rappen", initial_amount: "initial_rappen" };
  const columns = Object.keys(updates).map((key) => columnMap[key] || key);
  const values = Object.keys(updates).map((key) => updates[key as keyof typeof updates]);
  await queryDatabase(`UPDATE budget_goals SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(", ")}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2}`, [...values, timestamp(), goalId]);
  return (await fetchBudgetGoals()).find((goal) => goal.id === goalId) || null;
}

export async function contributeToBudgetGoal(goalId: number, payload: unknown): Promise<BudgetGoal | null> {
  await ensureBudgetReady();
  const input = requireObject(payload);
  rejectUnexpected(input, ["amount", "date", "notes"]);
  const amount = toRappen(input.amount, "amount");
  const date = parseDate(input.date ?? today(), "date")!;
  const notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  const contributed = await withTransaction(async (connection) => {
    const goal = await connection.query("SELECT id FROM budget_goals WHERE id = $1", [goalId]);
    if (!goal.rows[0]) return null;
    await connection.query(
      "INSERT INTO budget_goal_contributions (goal_id, transaction_id, amount_rappen, contributed_on, notes, created_at) VALUES ($1, NULL, $2, $3, $4, $5)",
      [goalId, amount, date, notes, timestamp()]
    );
    return goalId;
  });
  if (!contributed) return null;
  return (await fetchBudgetGoals()).find((goal) => goal.id === goalId) || null;
}

export async function fetchBudgetCreditors(): Promise<BudgetCreditor[]> {
  await ensureBudgetReady();
  const result = await queryDatabase("SELECT * FROM budget_creditors ORDER BY status ASC, LOWER(name) ASC");
  return result.rows.map(rowToCreditor);
}

export async function createBudgetCreditor(payload: unknown): Promise<BudgetCreditor> {
  await ensureBudgetReady();
  const creditor = normalizeCreditor(payload) as CreditorPayload;
  const now = timestamp();
  const result = await queryDatabase(
    `INSERT INTO budget_creditors (name, creditor_name, original_rappen, open_rappen, monthly_payment_rappen, is_budgeted, start_date, status, notes, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING *`,
    [creditor.name, creditor.creditor_name, creditor.original_amount, creditor.open_amount, creditor.monthly_payment, creditor.is_budgeted, creditor.start_date, creditor.status, creditor.notes, now]
  );
  return rowToCreditor(result.rows[0]!);
}

export async function updateBudgetCreditor(creditorId: number, payload: unknown): Promise<BudgetCreditor | null> {
  await ensureBudgetReady();
  const updates = normalizeCreditor(payload, true);
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  const columnMap: Record<string, string> = { original_amount: "original_rappen", open_amount: "open_rappen", monthly_payment: "monthly_payment_rappen" };
  const columns = Object.keys(updates).map((key) => columnMap[key] || key);
  const values = Object.keys(updates).map((key) => updates[key as keyof typeof updates]);
  const result = await queryDatabase(`UPDATE budget_creditors SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(", ")}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2} RETURNING *`, [...values, timestamp(), creditorId]);
  return result.rows[0] ? rowToCreditor(result.rows[0]) : null;
}

export async function recordBudgetCreditorPayment(creditorId: number, payload: unknown): Promise<BudgetCreditor | null> {
  await ensureBudgetReady();
  const input = requireObject(payload);
  rejectUnexpected(input, ["amount", "date", "notes"]);
  const amount = toRappen(input.amount, "amount");
  const date = parseDate(input.date ?? today(), "date")!;
  const notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  return withTransaction(async (connection) => {
    const current = await connection.query("SELECT * FROM budget_creditors WHERE id = $1", [creditorId]);
    const creditor = current.rows[0];
    if (!creditor) return null;
    if (amount > asNumber(creditor.open_rappen)) throw new ValidationError("Payment cannot exceed the outstanding amount.");
    const categoryId = await findCategoryId(connection, "Kreditoren");
    const now = timestamp();
    const transaction = await connection.query(
      `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, created_at, updated_at)
       VALUES ($1, $2, $3, $4, '', 'manual', $4, $5, 'paid', TRUE, FALSE, $6, $6) RETURNING id`,
      [date, amount, categoryId, creditor.name, notes, now]
    );
    await connection.query(
      "INSERT INTO budget_creditor_payments (creditor_id, transaction_id, amount_rappen, paid_on, notes, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
      [creditorId, transaction.rows[0]!.id, amount, date, notes, now]
    );
    const open = asNumber(creditor.open_rappen) - amount;
    const status = open === 0 ? "settled" : open < asNumber(creditor.original_rappen) ? "partial" : "open";
    const updated = await connection.query("UPDATE budget_creditors SET open_rappen = $1, status = $2, updated_at = $3 WHERE id = $4 RETURNING *", [open, status, now, creditorId]);
    return rowToCreditor(updated.rows[0]!);
  });
}

type ParsedReceiptLine = { rawText: string; name: string; totalRappen: number | null; confidence: number; group: "food" | "household" | "health" | "other" };

function parseReceiptText(rawText: string): { merchant: string; receiptDate: string | null; totalRappen: number | null; lines: ParsedReceiptLine[] } {
  const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const dateMatch = rawText.match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})\b/);
  const receiptDate = dateMatch ? `${dateMatch[3]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[1].padStart(2, "0")}` : null;
  const totalMatches = [...rawText.matchAll(/(?:total|summe|betrag)\s*[:=]?\s*(\d+[.,]\d{2})/gi)];
  const lastTotal = totalMatches.at(-1)?.[1];
  const totalRappen = lastTotal ? Math.round(Number(lastTotal.replace(",", ".")) * 100) : null;
  const parsedLines = lines.filter((line) => !/(?:total|summe|mwst|vat|karte|cash|bar|twint|coop|migros)/i.test(line)).map((line) => {
    const price = line.match(/(\d+[.,]\d{2})\s*(?:CHF)?\s*$/i)?.[1];
    const normalized = line.toLowerCase();
    const group: ParsedReceiptLine["group"] = /medik|apothek|vitamin|pflaster|salbe/.test(normalized) ? "health" : /putz|wasch|papier|dusch|shampoo|seife/.test(normalized) ? "household" : /milch|brot|gemüse|frucht|apfel|banane|fleisch|käse|joghurt|wasser|cola|pasta|reis/.test(normalized) ? "food" : "other";
    return { rawText: line, name: line.replace(/\d+[.,]\d{2}\s*(?:CHF)?\s*$/i, "").trim() || line, totalRappen: price ? Math.round(Number(price.replace(",", ".")) * 100) : null, confidence: price ? 0.72 : 0.46, group };
  });
  return { merchant: lines[0] || "", receiptDate, totalRappen, lines: parsedLines };
}

async function suggestionCategory(connection: DatabaseExecutor, group: ParsedReceiptLine["group"]): Promise<number | null> {
  const target = group === "health" ? "Medikamente" : group === "household" ? "Putzmittel / Haushalt" : group === "food" ? "Supermarkt" : "Lebensmittel & Haushalt";
  const result = await connection.query("SELECT id FROM budget_categories WHERE LOWER(name) = LOWER($1) LIMIT 1", [target]);
  return result.rows[0] ? asNumber(result.rows[0].id) : null;
}

export async function createBudgetReceiptDraft(payload: unknown): Promise<BudgetReceipt> {
  await ensureBudgetReady();
  const input = requireObject(payload);
  rejectUnexpected(input, ["raw_text", "file_name"]);
  const rawText = cleanText(input.raw_text, "raw_text", { required: true, maxLength: 20_000 });
  const fileName = cleanText(input.file_name || "", "file_name", { maxLength: 180 });
  const parsed = parseReceiptText(rawText);
  const now = timestamp();
  return withTransaction(async (connection) => {
    const created = await connection.query(
      `INSERT INTO budget_receipts (merchant, receipt_date, total_rappen, payment_method, raw_text, file_name, ocr_confidence, status, transaction_id, created_at, updated_at)
       VALUES ($1, $2, $3, '', $4, $5, $6, 'parsed', NULL, $7, $7) RETURNING *`,
      [parsed.merchant, parsed.receiptDate, parsed.totalRappen, rawText, fileName, parsed.lines.length ? 0.65 : 0.2, now]
    );
    const receipt = created.rows[0]!;
    const receiptLines: BudgetReceiptLineItem[] = [];
    for (const line of parsed.lines) {
      const categoryId = await suggestionCategory(connection, line.group);
      const inserted = await connection.query(
        `INSERT INTO budget_receipt_line_items (receipt_id, raw_text, name, quantity, unit_price_rappen, total_price_rappen, suggested_category_id, confirmed_category_id, confidence, is_food, is_household, is_health, notes)
         VALUES ($1, $2, $3, NULL, NULL, $4, $5, NULL, $6, $7, $8, $9, '') RETURNING *`,
        [receipt.id, line.rawText, line.name, line.totalRappen, categoryId, line.confidence, line.group === "food", line.group === "household", line.group === "health"]
      );
      receiptLines.push(rowToReceiptLine(inserted.rows[0]!));
    }
    return { id: asNumber(receipt.id), merchant: String(receipt.merchant), receiptDate: receipt.receipt_date == null ? null : String(receipt.receipt_date), totalRappen: receipt.total_rappen == null ? null : asNumber(receipt.total_rappen), paymentMethod: "", rawText: String(receipt.raw_text), fileName: String(receipt.file_name), ocrConfidence: asNumber(receipt.ocr_confidence), status: "parsed", transactionId: null, createdAt: String(receipt.created_at), lines: receiptLines };
  });
}

export async function getBudgetReceipt(receiptId: number): Promise<BudgetReceipt | null> {
  await ensureBudgetReady();
  const receipt = await queryDatabase("SELECT * FROM budget_receipts WHERE id = $1", [receiptId]);
  const row = receipt.rows[0];
  if (!row) return null;
  const lines = await queryDatabase("SELECT * FROM budget_receipt_line_items WHERE receipt_id = $1 ORDER BY id ASC", [receiptId]);
  return { id: asNumber(row.id), merchant: String(row.merchant), receiptDate: row.receipt_date == null ? null : String(row.receipt_date), totalRappen: row.total_rappen == null ? null : asNumber(row.total_rappen), paymentMethod: String(row.payment_method), rawText: String(row.raw_text), fileName: String(row.file_name), ocrConfidence: asNumber(row.ocr_confidence), status: String(row.status) as BudgetReceipt["status"], transactionId: row.transaction_id == null ? null : asNumber(row.transaction_id), createdAt: String(row.created_at), lines: lines.rows.map(rowToReceiptLine) };
}

export async function confirmBudgetReceipt(receiptId: number, payload: unknown): Promise<BudgetTransaction | null> {
  await ensureBudgetReady();
  const input = requireObject(payload);
  rejectUnexpected(input, ["date", "amount", "category_id", "merchant", "payment_method", "notes"]);
  const date = parseDate(input.date ?? today(), "date")!;
  const amount = toRappen(input.amount, "amount");
  const categoryId = parsePositiveInteger(input.category_id, "category_id");
  const merchant = cleanText(input.merchant || "", "merchant");
  const paymentMethod = cleanText(input.payment_method || "", "payment_method", { maxLength: 50 });
  const notes = cleanText(input.notes || "", "notes", { maxLength: 1_000 });
  return withTransaction(async (connection) => {
    const receiptResult = await connection.query("SELECT * FROM budget_receipts WHERE id = $1", [receiptId]);
    const receipt = receiptResult.rows[0];
    if (!receipt || receipt.status === "confirmed") return null;
    await categoryExists(connection, categoryId);
    const now = timestamp();
    const transaction = await connection.query(
      `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, receipt_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'receipt_ocr', 'Beleg', $6, 'paid', TRUE, FALSE, $7, $8, $8) RETURNING *`,
      [date, amount, categoryId, merchant || receipt.merchant, paymentMethod, notes, receiptId, now]
    );
    await connection.query("UPDATE budget_receipts SET merchant = $1, receipt_date = $2, total_rappen = $3, payment_method = $4, status = 'confirmed', transaction_id = $5, updated_at = $6 WHERE id = $7", [merchant || receipt.merchant, date, amount, paymentMethod, transaction.rows[0]!.id, now, receiptId]);
    const category = await connection.query("SELECT name, kind FROM budget_categories WHERE id = $1", [categoryId]);
    return rowToTransaction({ ...transaction.rows[0]!, category_name: category.rows[0]!.name, category_kind: category.rows[0]!.kind });
  });
}

export async function getBudgetDashboard(monthValue?: string | null, scenario: BudgetScenario = "current"): Promise<BudgetDashboard> {
  await ensureBudgetReady();
  const month = parseMonth(monthValue);
  if (!["current", "target"].includes(scenario)) throw new ValidationError("scenario must be current or target.");
  const period = await getBudgetPeriod(month);
  await ensureBudgetPeriodTransactions(period);
  const [categoriesResult, planResult, transactionResult, goals, creditors] = await Promise.all([
    queryDatabase("SELECT * FROM budget_categories WHERE active = TRUE ORDER BY sort_order ASC, LOWER(name) ASC"),
    queryDatabase(
      `SELECT c.id, c.monthly_budget_rappen, c.yearly_budget_rappen, COALESCE(p.monthly_budget_rappen, c.monthly_budget_rappen) AS plan_monthly_rappen, COALESCE(p.yearly_budget_rappen, c.yearly_budget_rappen) AS plan_yearly_rappen FROM budget_categories c LEFT JOIN budget_category_plans p ON p.category_id = c.id AND p.scenario = $1`,
      [scenario]
    ),
    queryDatabase(
      `SELECT t.*, c.name AS category_name, c.kind AS category_kind FROM budget_transactions t JOIN budget_categories c ON c.id = t.category_id WHERE t.occurred_on >= $1 AND t.occurred_on <= $2 AND t.status <> 'cancelled' ORDER BY t.occurred_on DESC, t.id DESC`,
      [period.startDate, period.endDate]
    ),
    fetchBudgetGoals(),
    fetchBudgetCreditors()
  ]);
  const categories = categoriesResult.rows.map(rowToCategory);
  const plans = new Map(planResult.rows.map((row) => [asNumber(row.id), asNumber(row.plan_monthly_rappen) + Math.round(asNumber(row.plan_yearly_rappen) / 12)]));
  const rootFor = new Map<number, number>();
  for (const category of categories) rootFor.set(category.id, category.parentId ?? category.id);
  const roots = categories.filter((category) => category.parentId === null);
  const transactions = transactionResult.rows.map(rowToTransaction);
  const plannedByRoot = new Map<number, number>();
  const actualByRoot = new Map<number, number>();
  let fixedPlannedRappen = 0;
  let plannedRevenueRappen = 0;
  let actualRevenueRappen = 0;
  for (const transaction of transactions) {
    const rootId = rootFor.get(transaction.categoryId) ?? transaction.categoryId;
    if (transaction.categoryKind === "income") {
      if (transaction.source === "recurring" && transaction.isBudgetRelevant) {
        plannedRevenueRappen += transaction.amountRappen;
      }
      if (transaction.status === "paid" && transaction.isBudgetRelevant) {
        actualRevenueRappen += transaction.amountRappen;
      }
      continue;
    }
    if (transaction.source === "recurring" && transaction.isBudgetRelevant) {
      fixedPlannedRappen += transaction.amountRappen;
    }
    if (transaction.status === "planned" && transaction.isBudgetRelevant) plannedByRoot.set(rootId, (plannedByRoot.get(rootId) || 0) + transaction.amountRappen);
    if (transaction.status === "paid" && transaction.isBudgetRelevant) actualByRoot.set(rootId, (actualByRoot.get(rootId) || 0) + transaction.amountRappen);
  }
  const summaries: BudgetCategorySummary[] = roots.filter((root) => root.kind !== "income").map((root) => {
    const budget = plans.get(root.id) || 0;
    const actual = actualByRoot.get(root.id) || 0;
    const planned = plannedByRoot.get(root.id) || 0;
    const progress = budget ? Math.round((actual / budget) * 1000) / 10 : 0;
    return { categoryId: root.id, categoryName: root.name, budgetRappen: budget, plannedRappen: planned, actualRappen: actual, remainingRappen: budget - actual, progressPercent: progress, tone: budget === 0 ? "neutral" : progress < 80 ? "green" : progress <= 100 ? "yellow" : "red" };
  });
  const safeIncomeRappen = roots.filter((root) => root.kind === "income").reduce((sum, root) => sum + (plans.get(root.id) || 0), 0);
  const plannedBudgetRappen = summaries.reduce((sum, summary) => sum + summary.budgetRappen, 0);
  const spentRappen = summaries.reduce((sum, summary) => sum + summary.actualRappen, 0);
  return {
    month,
    periodStart: period.startDate,
    periodEnd: period.endDate,
    scenario,
    currency: CURRENCY,
    safeIncomeRappen,
    plannedBudgetRappen,
    fixedPlannedRappen,
    spentRappen,
    budgetRemainingRappen: plannedBudgetRappen - spentRappen,
    unallocatedRappen: safeIncomeRappen - plannedBudgetRappen,
    budgetProgressPercent: plannedBudgetRappen
      ? Math.round((spentRappen / plannedBudgetRappen) * 1000) / 10
      : 0,
    plannedRevenueRappen,
    actualRevenueRappen,
    actualBalanceRappen: actualRevenueRappen - spentRappen,
    categories: summaries,
    goals,
    creditors,
    recentTransactions: transactions.slice(0, 8)
  };
}

export async function buildBudgetExport(): Promise<Record<string, unknown>> {
  await ensureBudgetReady();
  const [categories, items, transactions, goals, creditors, periods] = await Promise.all([
    fetchBudgetCategories(),
    fetchBudgetItems(),
    fetchBudgetTransactions(),
    fetchBudgetGoals(),
    fetchBudgetCreditors(),
    queryDatabase("SELECT month_key, start_date FROM budget_periods ORDER BY month_key ASC")
  ]);
  return {
    exportedAt: timestamp(),
    currency: CURRENCY,
    categories,
    budgetItems: items,
    budgetPeriods: periods.rows,
    transactions,
    goals,
    creditors
  };
}

export const budgetMoney = { fromRappen };
