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
  BudgetCategoryFrequency,
  BudgetCategoryKind,
  BudgetCategorySummary,
  BudgetAccount,
  BudgetAccountEntryType,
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
  BudgetTransactionStatus,
  BudgetYearMonthSummary,
  BudgetYearOverview
} from "@/lib/types";

const CURRENCY = "CHF" as const;
const MAX_TEXT_LENGTH = 240;
const CATEGORY_KINDS: BudgetCategoryKind[] = ["income", "expense", "saving", "liability"];
const CATEGORY_BUDGET_FREQUENCIES: BudgetCategoryFrequency[] = ["monthly", "quarterly", "semiannual", "yearly"];
const FREQUENCIES: BudgetFrequency[] = ["monthly", "yearly", "semiannual", "quarterly", "one_time"];
const TRANSACTION_STATUSES: BudgetTransactionStatus[] = ["planned", "paid", "cancelled"];
const TRANSACTION_SOURCES: BudgetTransactionSource[] = ["manual", "recurring", "receipt_ocr", "import"];
const ACCOUNT_ENTRY_TYPES: BudgetAccountEntryType[] = ["credit", "debit"];
const BUDGET_OVERVIEW_START_MONTH_KEY = "budget_overview_start_month";

type RecommendedBudgetCategoryDefinition = {
  name: string;
  kind: BudgetCategoryKind;
  legacyCurrentMonthlyRappen: number;
  legacyTargetMonthlyRappen: number;
  children: readonly string[];
};

const RECOMMENDED_BUDGET_CATEGORIES: readonly RecommendedBudgetCategoryDefinition[] = [
  {
    name: "Income",
    kind: "income",
    legacyCurrentMonthlyRappen: 720_000,
    legacyTargetMonthlyRappen: 720_000,
    children: ["Base monthly salary", "On-call duty", "Weekend and night work", "13th salary", "Fire service compensation"]
  },
  {
    name: "Housing",
    kind: "expense",
    legacyCurrentMonthlyRappen: 255_940,
    legacyTargetMonthlyRappen: 255_940,
    children: ["Rent incl. service charges", "Electricity", "Internet", "TV", "Serafe", "Parking space"]
  },
  {
    name: "Insurance & Pension",
    kind: "expense",
    legacyCurrentMonthlyRappen: 137_340,
    legacyTargetMonthlyRappen: 147_825,
    children: ["KVG basic insurance", "Supplementary health insurance", "Health deductible costs", "Household contents insurance", "Legal protection insurance", "Car insurance", "Motorcycle insurance", "Pillar 3a", "Pillar 3b"]
  },
  {
    name: "Mobility",
    kind: "expense",
    legacyCurrentMonthlyRappen: 71_140,
    legacyTargetMonthlyRappen: 71_140,
    children: ["Car leasing", "Fuel", "Car servicing", "Motorcycle servicing", "Tyres", "Motorway vignette", "Road tax - car", "Road tax - motorcycle", "Half Fare Travelcard", "External parking fees", "Car wash / care"]
  },
  {
    name: "Communication & Subscriptions",
    kind: "expense",
    legacyCurrentMonthlyRappen: 19_820,
    legacyTargetMonthlyRappen: 15_150,
    children: ["Mobile phone plan", "Streaming subscriptions", "Microsoft 365 Family", "Gym", "Club memberships", "Bank and credit card fees"]
  },
  {
    name: "Groceries & Household",
    kind: "expense",
    legacyCurrentMonthlyRappen: 59_300,
    legacyTargetMonthlyRappen: 59_300,
    children: ["Supermarket", "SodaStream gas", "Drugstore", "Cleaning supplies / household", "Vegetables & fruit", "Drinks"]
  },
  {
    name: "Dining Out & Leisure",
    kind: "expense",
    legacyCurrentMonthlyRappen: 25_000,
    legacyTargetMonthlyRappen: 25_000,
    children: ["Canteen", "Lunch out", "General leisure"]
  },
  {
    name: "Personal & Health",
    kind: "expense",
    legacyCurrentMonthlyRappen: 23_000,
    legacyTargetMonthlyRappen: 23_000,
    children: ["Clothing / shoes", "Hairdresser", "Medicine", "Donations"]
  },
  {
    name: "Taxes",
    kind: "saving",
    legacyCurrentMonthlyRappen: 100_000,
    legacyTargetMonthlyRappen: 100_000,
    children: ["Tax provision"]
  },
  {
    name: "Savings & Reserves",
    kind: "saving",
    legacyCurrentMonthlyRappen: 25_000,
    legacyTargetMonthlyRappen: 25_000,
    children: ["Emergency fund"]
  },
  {
    name: "Annual Goals",
    kind: "saving",
    legacyCurrentMonthlyRappen: 0,
    legacyTargetMonthlyRappen: 0,
    children: ["Vacation", "Gifts", "Dentist / glasses / additional costs"]
  },
  {
    name: "Creditors",
    kind: "liability",
    legacyCurrentMonthlyRappen: 0,
    legacyTargetMonthlyRappen: 0,
    children: ["Family loan"]
  }
];

type CategoryPayload = {
  name: string;
  parent_id: number | null;
  kind: BudgetCategoryKind;
  budget_amount?: number;
  budget_frequency?: BudgetCategoryFrequency;
  monthly_budget: number;
  yearly_budget: number;
  target_budget_amount?: number;
  target_budget_frequency?: BudgetCategoryFrequency;
  target_monthly_budget: number;
  target_yearly_budget: number;
  active: boolean;
  sort_order: number;
};

type BudgetItemPayload = {
  name: string;
  category_id: number;
  account_id: number | null;
  account_entry_type: BudgetAccountEntryType | null;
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
  account_id: number | null;
  account_entry_type: BudgetAccountEntryType | null;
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

type AccountPayload = {
  name: string;
  initial_amount: number;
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

type CategoryPlanValues = {
  budgetAmountRappen: number;
  budgetFrequency: BudgetCategoryFrequency;
  monthlyBudgetRappen: number;
  yearlyBudgetRappen: number;
};

type CategoryPlanInput = {
  budgetAmountRappen?: number;
  budgetFrequency?: BudgetCategoryFrequency;
  monthlyBudgetRappen?: number;
  yearlyBudgetRappen?: number;
};

function categoryFrequencyMonths(frequency: BudgetCategoryFrequency): number {
  if (frequency === "quarterly") return 3;
  if (frequency === "semiannual") return 6;
  if (frequency === "yearly") return 12;
  return 1;
}

function monthlyBudgetFromCategoryAmount(amountRappen: number, frequency: BudgetCategoryFrequency): number {
  return Math.round(amountRappen / categoryFrequencyMonths(frequency));
}

function categoryAmountFromPlan(
  monthlyBudgetRappen: number,
  yearlyBudgetRappen: number,
  frequency: BudgetCategoryFrequency
): number {
  const monthlyEquivalent = monthlyBudgetRappen + Math.round(yearlyBudgetRappen / 12);
  return monthlyEquivalent * categoryFrequencyMonths(frequency);
}

function normalizeCategoryPlanInput(
  input: CategoryPlanInput,
  fallback: CategoryPlanValues = {
    budgetAmountRappen: 0,
    budgetFrequency: "monthly",
    monthlyBudgetRappen: 0,
    yearlyBudgetRappen: 0
  }
): CategoryPlanValues {
  if (input.budgetAmountRappen !== undefined || input.budgetFrequency !== undefined) {
    const budgetFrequency = input.budgetFrequency ?? fallback.budgetFrequency;
    const budgetAmountRappen = input.budgetAmountRappen ?? fallback.budgetAmountRappen;
    return {
      budgetAmountRappen,
      budgetFrequency,
      monthlyBudgetRappen: monthlyBudgetFromCategoryAmount(budgetAmountRappen, budgetFrequency),
      yearlyBudgetRappen: 0
    };
  }

  if (input.monthlyBudgetRappen !== undefined || input.yearlyBudgetRappen !== undefined) {
    const monthlyBudgetRappen = input.monthlyBudgetRappen ?? fallback.monthlyBudgetRappen;
    const yearlyBudgetRappen = input.yearlyBudgetRappen ?? fallback.yearlyBudgetRappen;
    return {
      budgetAmountRappen: monthlyBudgetRappen + Math.round(yearlyBudgetRappen / 12),
      budgetFrequency: "monthly",
      monthlyBudgetRappen,
      yearlyBudgetRappen
    };
  }

  return fallback;
}

function rowToCategoryPlan(row: DatabaseRow): CategoryPlanValues {
  const budgetFrequency = CATEGORY_BUDGET_FREQUENCIES.includes(String(row.budget_frequency) as BudgetCategoryFrequency)
    ? (String(row.budget_frequency) as BudgetCategoryFrequency)
    : "monthly";
  const monthlyBudgetRappen = asNumber(row.monthly_budget_rappen);
  const yearlyBudgetRappen = asNumber(row.yearly_budget_rappen);
  const storedBudgetAmountRappen = asNumber(row.budget_amount_rappen ?? 0);
  const budgetAmountRappen =
    storedBudgetAmountRappen > 0 || (monthlyBudgetRappen === 0 && yearlyBudgetRappen === 0)
      ? storedBudgetAmountRappen
      : categoryAmountFromPlan(monthlyBudgetRappen, yearlyBudgetRappen, budgetFrequency);

  return {
    budgetAmountRappen,
    budgetFrequency,
    monthlyBudgetRappen,
    yearlyBudgetRappen
  };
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

function parseYear(value?: string | null): number {
  const fallback = today().slice(0, 4);
  const yearText = (value || fallback).trim();
  if (!/^\d{4}$/.test(yearText)) {
    throw new ValidationError("year must use YYYY format.");
  }
  return Number(yearText);
}

function parseYearStartMonth(value?: string | null): number {
  if (value == null || value === "") return 1;
  if (!/^\d{1,2}$/.test(value.trim())) {
    throw new ValidationError("startMonth must be a number from 1 to 12.");
  }
  const startMonth = Number(value);
  if (startMonth < 1 || startMonth > 12) {
    throw new ValidationError("startMonth must be a number from 1 to 12.");
  }
  return startMonth;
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
  return `${shiftMonth(month, -1)}-25`;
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
    "budget_amount",
    "budget_frequency",
    "monthly_budget",
    "yearly_budget",
    "target_budget_amount",
    "target_budget_frequency",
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
  if ("budget_amount" in input) result.budget_amount = toRappen(input.budget_amount ?? 0, "budget_amount", { allowZero: true });
  if ("budget_frequency" in input) result.budget_frequency = assertAllowed(input.budget_frequency ?? "monthly", CATEGORY_BUDGET_FREQUENCIES, "budget_frequency");
  if (!partial || "monthly_budget" in input) result.monthly_budget = toRappen(input.monthly_budget ?? 0, "monthly_budget", { allowZero: true });
  if (!partial || "yearly_budget" in input) result.yearly_budget = toRappen(input.yearly_budget ?? 0, "yearly_budget", { allowZero: true });
  if ("target_budget_amount" in input) result.target_budget_amount = toRappen(input.target_budget_amount ?? 0, "target_budget_amount", { allowZero: true });
  if ("target_budget_frequency" in input) result.target_budget_frequency = assertAllowed(input.target_budget_frequency ?? "monthly", CATEGORY_BUDGET_FREQUENCIES, "target_budget_frequency");
  if (
    "target_monthly_budget" in input ||
    (!partial && !("target_budget_amount" in input) && !("budget_amount" in input))
  ) {
    result.target_monthly_budget = toRappen(input.target_monthly_budget ?? input.monthly_budget ?? 0, "target_monthly_budget", { allowZero: true });
  }
  if (
    "target_yearly_budget" in input ||
    (!partial && !("target_budget_amount" in input) && !("budget_amount" in input))
  ) {
    result.target_yearly_budget = toRappen(input.target_yearly_budget ?? input.yearly_budget ?? 0, "target_yearly_budget", { allowZero: true });
  }
  if (!partial || "active" in input) result.active = parseBoolean(input.active ?? true, "active");
  if (!partial || "sort_order" in input) result.sort_order = parsePositiveInteger(input.sort_order ?? 0, "sort_order", 0);
  return result;
}

function normalizeBudgetItem(payload: unknown, partial = false): Partial<BudgetItemPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["name", "category_id", "account_id", "account_entry_type", "amount", "frequency", "due_day", "due_month", "start_date", "end_date", "payment_method", "auto_book", "is_active", "notes"]);
  const result: Partial<BudgetItemPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true });
  if (!partial || "category_id" in input) result.category_id = parsePositiveInteger(input.category_id, "category_id");
  if (!partial || "account_id" in input) result.account_id = input.account_id === null || input.account_id === "" || input.account_id === undefined ? null : parsePositiveInteger(input.account_id, "account_id");
  if (!partial || "account_entry_type" in input) result.account_entry_type = input.account_entry_type === null || input.account_entry_type === "" || input.account_entry_type === undefined ? null : assertAllowed(input.account_entry_type, ACCOUNT_ENTRY_TYPES, "account_entry_type");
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
  rejectUnexpected(input, ["date", "amount", "category_id", "account_id", "account_entry_type", "merchant", "payment_method", "source", "description", "notes", "status", "is_budget_relevant", "is_tax_relevant"]);
  const result: Partial<TransactionPayload> = {};
  if (!partial || "date" in input) result.date = parseDate(input.date ?? today(), "date")!;
  if (!partial || "amount" in input) result.amount = toRappen(input.amount, "amount");
  if (!partial || "category_id" in input) result.category_id = parsePositiveInteger(input.category_id, "category_id");
  if (!partial || "account_id" in input) result.account_id = input.account_id === null || input.account_id === "" || input.account_id === undefined ? null : parsePositiveInteger(input.account_id, "account_id");
  if (!partial || "account_entry_type" in input) result.account_entry_type = input.account_entry_type === null || input.account_entry_type === "" || input.account_entry_type === undefined ? null : assertAllowed(input.account_entry_type, ACCOUNT_ENTRY_TYPES, "account_entry_type");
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

function normalizeAccount(payload: unknown, partial = false): Partial<AccountPayload> {
  const input = requireObject(payload);
  rejectUnexpected(input, ["name", "initial_amount", "notes"]);
  const result: Partial<AccountPayload> = {};
  if (!partial || "name" in input) result.name = cleanText(input.name, "name", { required: true, maxLength: 80 });
  if (!partial || "initial_amount" in input) result.initial_amount = toRappen(input.initial_amount ?? 0, "initial_amount", { allowZero: true });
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
  const plan = rowToCategoryPlan(row);
  return {
    id: asNumber(row.id),
    name: String(row.name),
    parentId: row.parent_id === null || row.parent_id === undefined ? null : asNumber(row.parent_id),
    kind: String(row.kind) as BudgetCategoryKind,
    budgetAmountRappen: plan.budgetAmountRappen,
    budgetFrequency: plan.budgetFrequency,
    monthlyBudgetRappen: plan.monthlyBudgetRappen,
    yearlyBudgetRappen: plan.yearlyBudgetRappen,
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
    accountId: row.account_id == null ? null : asNumber(row.account_id),
    accountEntryType: row.account_entry_type == null ? null : String(row.account_entry_type) as BudgetAccountEntryType,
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
    accountId: row.account_id == null ? null : asNumber(row.account_id),
    accountEntryType: row.account_entry_type == null ? null : String(row.account_entry_type) as BudgetAccountEntryType,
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

function rowToAccount(row: DatabaseRow): BudgetAccount {
  return {
    id: asNumber(row.id), name: String(row.name), initialRappen: asNumber(row.initial_rappen),
    currentRappen: asNumber(row.current_rappen ?? row.initial_rappen),
    plannedTransferRappen: asNumber(row.planned_transfer_rappen ?? 0), notes: String(row.notes),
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

async function validateAccountLink(
  connection: DatabaseExecutor,
  accountId: number | null,
  entryType: BudgetAccountEntryType | null
): Promise<void> {
  if (accountId === null && entryType === null) return;
  if (accountId === null || entryType === null) {
    throw new ValidationError("account_id and account_entry_type must be provided together.");
  }
  const account = await connection.query("SELECT id FROM budget_accounts WHERE id = $1", [accountId]);
  if (!account.rows[0]) throw new ValidationError("Budget account not found.");
}

async function accountEntryTypeForCategory(
  connection: DatabaseExecutor,
  categoryId: number,
  accountId: number | null,
  entryType: BudgetAccountEntryType | null
): Promise<BudgetAccountEntryType | null> {
  await validateAccountLink(connection, accountId, entryType);
  if (accountId === null) return null;
  const category = await getCategoryMeta(connection, categoryId);
  return category?.kind === "saving" ? "credit" : entryType;
}

type CategoryMeta = {
  id: number;
  parentId: number | null;
  kind: BudgetCategoryKind;
};

async function getCategoryMeta(connection: DatabaseExecutor, categoryId: number): Promise<CategoryMeta | null> {
  const result = await connection.query<{ id: number; parent_id: number | null; kind: string }>(
    "SELECT id, parent_id, kind FROM budget_categories WHERE id = $1",
    [categoryId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: asNumber(row.id),
    parentId: row.parent_id == null ? null : asNumber(row.parent_id),
    kind: String(row.kind) as BudgetCategoryKind
  };
}

async function validateCategoryParent(
  connection: DatabaseExecutor,
  parentId: number,
  kind: BudgetCategoryKind,
  currentCategoryId?: number
): Promise<void> {
  const parent = await getCategoryMeta(connection, parentId);
  if (!parent) {
    throw new ValidationError("parent_id must reference an existing category.");
  }
  if (currentCategoryId != null && parent.id === currentCategoryId) {
    throw new ValidationError("A category cannot be its own parent.");
  }
  if (parent.parentId !== null) {
    throw new ValidationError("Subcategories can only be assigned to root categories.");
  }
  if (parent.kind !== kind) {
    throw new ValidationError("A subcategory must use the same kind as its parent.");
  }
}

async function synchronizeParentCategoryBudgets(
  connection: DatabaseExecutor,
  parentIds: Array<number | null | undefined>,
  now = timestamp()
): Promise<void> {
  const uniqueParentIds = [...new Set(parentIds.filter((parentId): parentId is number => parentId != null))]
    .sort((left, right) => left - right);

  for (const parentId of uniqueParentIds) {
    await connection.query("SELECT id FROM budget_categories WHERE id = $1 FOR UPDATE", [parentId]);
    const result = await connection.query<{
      id: number;
      budget_amount_rappen: number;
      budget_frequency: string;
      monthly_budget_rappen: number;
      yearly_budget_rappen: number;
      scenario: string | null;
      plan_budget_amount_rappen: number | null;
      plan_budget_frequency: string | null;
      plan_monthly_rappen: number | null;
      plan_yearly_rappen: number | null;
    }>(
      `SELECT
         c.id,
         c.budget_amount_rappen,
         c.budget_frequency,
         c.monthly_budget_rappen,
         c.yearly_budget_rappen,
         p.scenario,
         p.budget_amount_rappen AS plan_budget_amount_rappen,
         p.budget_frequency AS plan_budget_frequency,
         p.monthly_budget_rappen AS plan_monthly_rappen,
         p.yearly_budget_rappen AS plan_yearly_rappen
       FROM budget_categories c
       LEFT JOIN budget_category_plans p ON p.category_id = c.id
       WHERE c.parent_id = $1`,
      [parentId]
    );
    const children = new Map<number, {
      budgetAmountRappen: number;
      budgetFrequency: BudgetCategoryFrequency;
      monthlyBudgetRappen: number;
      yearlyBudgetRappen: number;
      plans: Map<string, CategoryPlanValues>;
    }>();

    for (const row of result.rows) {
      const childId = asNumber(row.id);
      const categoryPlan = rowToCategoryPlan(row);
      const child = children.get(childId) || {
        budgetAmountRappen: categoryPlan.budgetAmountRappen,
        budgetFrequency: categoryPlan.budgetFrequency,
        monthlyBudgetRappen: categoryPlan.monthlyBudgetRappen,
        yearlyBudgetRappen: categoryPlan.yearlyBudgetRappen,
        plans: new Map()
      };
      if (row.scenario) {
        child.plans.set(String(row.scenario), rowToCategoryPlan({
          budget_amount_rappen: row.plan_budget_amount_rappen,
          budget_frequency: row.plan_budget_frequency,
          monthly_budget_rappen: row.plan_monthly_rappen,
          yearly_budget_rappen: row.plan_yearly_rappen
        }));
      }
      children.set(childId, child);
    }

    const totals = {
      current: { monthlyRappen: 0, yearlyRappen: 0 },
      target: { monthlyRappen: 0, yearlyRappen: 0 }
    };
    for (const child of children.values()) {
      for (const scenario of ["current", "target"] as const) {
        const plan = child.plans.get(scenario) || child;
        totals[scenario].monthlyRappen += plan.monthlyBudgetRappen;
        totals[scenario].yearlyRappen += plan.yearlyBudgetRappen;
      }
    }

    await connection.query(
      `UPDATE budget_categories
       SET budget_amount_rappen = $1,
           budget_frequency = 'monthly',
           monthly_budget_rappen = $1,
           yearly_budget_rappen = 0,
           updated_at = $2
       WHERE id = $3`,
      [
        totals.current.monthlyRappen + Math.round(totals.current.yearlyRappen / 12),
        now,
        parentId
      ]
    );
    for (const scenario of ["current", "target"] as const) {
      await connection.query(
        `INSERT INTO budget_category_plans
           (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
         VALUES ($1, $2, $3, 'monthly', $3, 0, $4, $4)
         ON CONFLICT (category_id, scenario)
         DO UPDATE SET
           budget_amount_rappen = $3,
           budget_frequency = 'monthly',
           monthly_budget_rappen = $3,
           yearly_budget_rappen = 0,
           updated_at = $4`,
        [
          parentId,
          scenario,
          totals[scenario].monthlyRappen + Math.round(totals[scenario].yearlyRappen / 12),
          now
        ]
      );
    }
  }
}

async function insertRecommendedBudgetCategory(
  connection: DatabaseExecutor,
  values: {
    name: string;
    parentId: number | null;
    kind: BudgetCategoryKind;
    sortOrder: number;
  }
): Promise<number> {
  const now = timestamp();
  const created = await connection.query<{ id: number }>(
    `INSERT INTO budget_categories
       (name, parent_id, kind, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
     VALUES ($1, $2, $3, 0, 'monthly', 0, 0, TRUE, $4, $5, $5)
     RETURNING id`,
    [values.name, values.parentId, values.kind, values.sortOrder, now]
  );
  const categoryId = asNumber(created.rows[0]!.id);
  await connection.query(
    `INSERT INTO budget_category_plans
       (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
     VALUES
       ($1, 'current', 0, 'monthly', 0, 0, $2, $2),
       ($1, 'target', 0, 'monthly', 0, 0, $2, $2)`,
    [categoryId, now]
  );
  return categoryId;
}

async function resetLegacyBudgetSeed(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query("SELECT value FROM budget_settings WHERE key = 'budget_reset_version'");
    if (marker.rows[0] && Number(marker.rows[0].value) >= 1) return;

    const legacySeed = await connection.query("SELECT value FROM budget_settings WHERE key = 'seed_version'");
    const now = timestamp();
    if (legacySeed.rows[0]) {
      await connection.query("DELETE FROM budget_goal_contributions");
      await connection.query("DELETE FROM budget_creditor_payments");
      await connection.query("DELETE FROM budget_transactions");
      await connection.query("DELETE FROM budget_receipt_line_items");
      await connection.query("DELETE FROM budget_receipts");
      await connection.query("DELETE FROM budget_items");
      await connection.query("DELETE FROM budget_goals");
      await connection.query("DELETE FROM budget_creditors");
      await connection.query("DELETE FROM budget_category_plans");
      await connection.query("DELETE FROM budget_categories");
      await connection.query("DELETE FROM budget_periods");
      await connection.query("DELETE FROM budget_settings WHERE key IN ('seed_version', 'budget_rules_version')");
    }
    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_reset_version', '1', $1, $1)
       ON CONFLICT (key) DO UPDATE SET value = '1', updated_at = $1`,
      [now]
    );
  });
}

async function migrateRecommendedCategoryDefaultsV2(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query(
      "SELECT value FROM budget_settings WHERE key = 'budget_recommended_category_defaults_version'"
    );
    if (marker.rows[0] && Number(marker.rows[0].value) >= 2) {
      return;
    }

    const now = timestamp();
    for (const definition of RECOMMENDED_BUDGET_CATEGORIES) {
      if (
        definition.legacyCurrentMonthlyRappen === 0 &&
        definition.legacyTargetMonthlyRappen === 0
      ) {
        continue;
      }
      const roots = await connection.query<{ id: number }>(
        `SELECT id
         FROM budget_categories
         WHERE parent_id IS NULL AND LOWER(name) = LOWER($1)
         ORDER BY id ASC
         LIMIT 1`,
        [definition.name]
      );
      const root = roots.rows[0];
      if (!root) {
        continue;
      }

      const categoryId = asNumber(root.id);
      const children = await connection.query<{ name: string }>(
        "SELECT name FROM budget_categories WHERE parent_id = $1",
        [categoryId]
      );
      const childNames = new Set(children.rows.map((row) => String(row.name).toLowerCase()));
      const hasCompleteImportedHierarchy = definition.children.every((name) =>
        childNames.has(name.toLowerCase())
      );
      if (!hasCompleteImportedHierarchy) {
        continue;
      }

      await connection.query(
        `UPDATE budget_categories
         SET monthly_budget_rappen = 0, updated_at = $1
         WHERE id = $2 AND monthly_budget_rappen = $3`,
        [now, categoryId, definition.legacyCurrentMonthlyRappen]
      );
      await connection.query(
        `UPDATE budget_category_plans
         SET monthly_budget_rappen = 0, updated_at = $1
         WHERE category_id = $2 AND scenario = 'current' AND monthly_budget_rappen = $3`,
        [now, categoryId, definition.legacyCurrentMonthlyRappen]
      );
      await connection.query(
        `UPDATE budget_category_plans
         SET monthly_budget_rappen = 0, updated_at = $1
         WHERE category_id = $2 AND scenario = 'target' AND monthly_budget_rappen = $3`,
        [now, categoryId, definition.legacyTargetMonthlyRappen]
      );
    }

    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_recommended_category_defaults_version', '2', $1, $1)
       ON CONFLICT (key) DO UPDATE SET value = '2', updated_at = $1`,
      [now]
    );
  });
}

async function migrateBudgetCategoryRollupsV1(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query(
      "SELECT value FROM budget_settings WHERE key = 'budget_category_rollups_version'"
    );
    if (marker.rows[0] && Number(marker.rows[0].value) >= 1) {
      return;
    }

    const roots = await connection.query<{ id: number }>(
      `SELECT DISTINCT root.id
       FROM budget_categories root
       JOIN budget_categories child ON child.parent_id = root.id
       WHERE root.parent_id IS NULL
       ORDER BY root.id ASC`
    );
    const now = timestamp();
    await synchronizeParentCategoryBudgets(
      connection,
      roots.rows.map((row) => asNumber(row.id)),
      now
    );
    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_category_rollups_version', '1', $1, $1)
       ON CONFLICT (key) DO UPDATE SET value = '1', updated_at = $1`,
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
    await resetLegacyBudgetSeed();
    await migrateBudgetRulesV2();
    await migrateBudgetPeriodLabelsV2();
    await migrateRecommendedCategoryDefaultsV2();
    await migrateBudgetCategoryRollupsV1();
    await migrateReserveAccountDirectionsV1();
  })().catch((error) => {
    budgetReadyPromises.delete(pool);
    throw error;
  });
  budgetReadyPromises.set(pool, initialization);
  await initialization;
}

async function migrateReserveAccountDirectionsV1(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query(
      "SELECT value FROM budget_settings WHERE key = 'budget_reserve_account_direction_version'"
    );
    if (marker.rows[0] && Number(marker.rows[0].value) >= 1) return;

    await connection.query(
      `UPDATE budget_items
       SET account_entry_type = 'credit'
       WHERE account_id IS NOT NULL
         AND category_id IN (SELECT id FROM budget_categories WHERE kind = 'saving')`
    );
    await connection.query(
      `UPDATE budget_transactions
       SET account_entry_type = 'credit'
       WHERE account_id IS NOT NULL
         AND category_id IN (SELECT id FROM budget_categories WHERE kind = 'saving')`
    );
    const now = timestamp();
    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_reserve_account_direction_version', '1', $1, $1)
       ON CONFLICT (key) DO UPDATE SET value = '1', updated_at = $1`,
      [now]
    );
  });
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

async function migrateBudgetPeriodLabelsV2(): Promise<void> {
  await withTransaction(async (connection) => {
    const marker = await connection.query(
      "SELECT value FROM budget_settings WHERE key = 'budget_period_label_version'"
    );
    if (marker.rows[0] && Number(marker.rows[0].value) >= 2) {
      return;
    }

    const periods = await connection.query<{ id: number; month_key: string }>(
      "SELECT id, month_key FROM budget_periods ORDER BY month_key DESC"
    );
    for (const period of periods.rows) {
      await connection.query(
        "UPDATE budget_periods SET month_key = $1 WHERE id = $2",
        [shiftMonth(String(period.month_key), 1), asNumber(period.id)]
      );
    }

    const now = timestamp();
    await connection.query(
      `INSERT INTO budget_settings (key, value, created_at, updated_at)
       VALUES ('budget_period_label_version', '2', $1, $1)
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
  const previousMonth = shiftMonth(month, -1);
  const nextMonth = shiftMonth(month, 1);
  const adjacentPeriods = await queryDatabase<{ month_key: string; start_date: string }>(
    "SELECT month_key, start_date FROM budget_periods WHERE month_key IN ($1, $2)",
    [previousMonth, nextMonth]
  );
  const adjacentStarts = new Map(
    adjacentPeriods.rows.map((row) => [String(row.month_key), String(row.start_date)])
  );
  const previousStart = adjacentStarts.get(previousMonth) || defaultPeriodStart(previousMonth);
  const nextStart = adjacentStarts.get(nextMonth) || defaultPeriodStart(nextMonth);
  if (startDate <= previousStart || startDate >= nextStart) {
    throw new ValidationError(
      `start_date must be after ${previousStart} and before ${nextStart} to keep budget periods chronological.`
    );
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

export async function getBudgetOverviewStartMonth(): Promise<number> {
  await ensureBudgetReady();
  const result = await queryDatabase<{ value: string }>(
    "SELECT value FROM budget_settings WHERE key = $1",
    [BUDGET_OVERVIEW_START_MONTH_KEY]
  );
  const storedValue = result.rows[0]?.value;
  return storedValue && /^([1-9]|1[0-2])$/.test(storedValue)
    ? Number(storedValue)
    : 1;
}

export async function updateBudgetOverviewStartMonth(payload: unknown): Promise<number> {
  await ensureBudgetReady();
  const input = requireObject(payload);
  rejectUnexpected(input, ["start_month"]);
  if (!("start_month" in input)) {
    throw new ValidationError("start_month is required.");
  }
  const startMonth = parseYearStartMonth(String(input.start_month));
  const now = timestamp();
  await queryDatabase(
    `INSERT INTO budget_settings (key, value, created_at, updated_at)
     VALUES ($1, $2, $3, $3)
     ON CONFLICT (key)
     DO UPDATE SET value = $2, updated_at = $3`,
    [BUDGET_OVERVIEW_START_MONTH_KEY, String(startMonth), now]
  );
  return startMonth;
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

export async function addRecommendedBudgetCategories(): Promise<{ createdCount: number; skippedCount: number }> {
  await ensureBudgetReady();
  return withTransaction(async (connection) => {
    const result = await connection.query<{
      id: number;
      name: string;
      parent_id: number | null;
      kind: string;
    }>("SELECT id, name, parent_id, kind FROM budget_categories ORDER BY id ASC");
    const existing = result.rows.map((row) => ({
      id: asNumber(row.id),
      name: String(row.name),
      parentId: row.parent_id == null ? null : asNumber(row.parent_id),
      kind: String(row.kind) as BudgetCategoryKind
    }));
    let createdCount = 0;
    let skippedCount = 0;
    const rootIds = new Set<number>();

    for (const [rootIndex, definition] of RECOMMENDED_BUDGET_CATEGORIES.entries()) {
      const normalizedRootName = definition.name.toLowerCase();
      let root = existing.find(
        (category) =>
          category.parentId === null &&
          category.name.toLowerCase() === normalizedRootName
      );

      if (root && root.kind !== definition.kind) {
        throw new ValidationError(
          `The existing root category "${definition.name}" must use the "${definition.kind}" type before the recommended categories can be added.`
        );
      }
      if (root) {
        skippedCount += 1;
      } else {
        const rootId = await insertRecommendedBudgetCategory(connection, {
          name: definition.name,
          parentId: null,
          kind: definition.kind,
          sortOrder: rootIndex * 10
        });
        root = {
          id: rootId,
          name: definition.name,
          parentId: null,
          kind: definition.kind
        };
        existing.push(root);
        createdCount += 1;
      }
      rootIds.add(root.id);

      for (const [childIndex, childName] of definition.children.entries()) {
        const normalizedChildName = childName.toLowerCase();
        const child = existing.find(
          (category) =>
            category.parentId === root.id &&
            category.name.toLowerCase() === normalizedChildName
        );
        if (child && child.kind !== definition.kind) {
          throw new ValidationError(
            `The existing category "${definition.name} / ${childName}" must use the "${definition.kind}" type before the recommended categories can be added.`
          );
        }
        if (child) {
          skippedCount += 1;
          continue;
        }

        const childId = await insertRecommendedBudgetCategory(connection, {
          name: childName,
          parentId: root.id,
          kind: definition.kind,
          sortOrder: childIndex
        });
        existing.push({
          id: childId,
          name: childName,
          parentId: root.id,
          kind: definition.kind
        });
        createdCount += 1;
      }
    }

    await synchronizeParentCategoryBudgets(connection, [...rootIds]);
    return { createdCount, skippedCount };
  });
}

export async function createBudgetCategory(payload: unknown): Promise<BudgetCategory> {
  await ensureBudgetReady();
  const category = normalizeCategory(payload) as CategoryPayload;
  const currentPlan = normalizeCategoryPlanInput({
    budgetAmountRappen: category.budget_amount,
    budgetFrequency: category.budget_frequency,
    monthlyBudgetRappen: category.monthly_budget,
    yearlyBudgetRappen: category.yearly_budget
  });
  const targetPlan = normalizeCategoryPlanInput({
    budgetAmountRappen: category.target_budget_amount,
    budgetFrequency: category.target_budget_frequency,
    monthlyBudgetRappen: category.target_monthly_budget,
    yearlyBudgetRappen: category.target_yearly_budget
  }, currentPlan);
  const now = timestamp();
  return withTransaction(async (connection) => {
    if (category.parent_id !== null) {
      await validateCategoryParent(connection, category.parent_id, category.kind);
    }
    const created = await connection.query(
      `INSERT INTO budget_categories
         (name, parent_id, kind, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, active, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
       RETURNING *`,
      [
        category.name,
        category.parent_id,
        category.kind,
        currentPlan.budgetAmountRappen,
        currentPlan.budgetFrequency,
        currentPlan.monthlyBudgetRappen,
        currentPlan.yearlyBudgetRappen,
        category.active,
        category.sort_order,
        now
      ]
    );
    const row = created.rows[0]!;
    await connection.query(
      `INSERT INTO budget_category_plans
         (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
       VALUES
         ($1, 'current', $2, $3, $4, $5, $10, $10),
         ($1, 'target', $6, $7, $8, $9, $10, $10)`,
      [
        row.id,
        currentPlan.budgetAmountRappen,
        currentPlan.budgetFrequency,
        currentPlan.monthlyBudgetRappen,
        currentPlan.yearlyBudgetRappen,
        targetPlan.budgetAmountRappen,
        targetPlan.budgetFrequency,
        targetPlan.monthlyBudgetRappen,
        targetPlan.yearlyBudgetRappen,
        now
      ]
    );
    await synchronizeParentCategoryBudgets(connection, [category.parent_id], now);
    return rowToCategory(row);
  });
}

export async function updateBudgetCategory(categoryId: number, payload: unknown): Promise<BudgetCategory | null> {
  await ensureBudgetReady();
  const updates = normalizeCategory(payload, true);
  const planFields = new Set([
    "budget_amount",
    "budget_frequency",
    "monthly_budget",
    "yearly_budget",
    "target_budget_amount",
    "target_budget_frequency",
    "target_monthly_budget",
    "target_yearly_budget"
  ]);
  const fields = Object.keys(updates).filter((key) => !planFields.has(key));
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  return withTransaction(async (connection) => {
    const currentResult = await connection.query("SELECT * FROM budget_categories WHERE id = $1 FOR UPDATE", [categoryId]);
    const currentRow = currentResult.rows[0];
    if (!currentRow) {
      return null;
    }
    const current = {
      parentId: currentRow.parent_id == null ? null : asNumber(currentRow.parent_id),
      kind: String(currentRow.kind) as BudgetCategoryKind
    };
    const updatesCurrentBudget = [
      updates.budget_amount,
      updates.budget_frequency,
      updates.monthly_budget,
      updates.yearly_budget
    ].some((value) => value !== undefined);
    const updatesTargetBudget = [
      updates.target_budget_amount,
      updates.target_budget_frequency,
      updates.target_monthly_budget,
      updates.target_yearly_budget
    ].some((value) => value !== undefined);
    const updatesBudget = updatesCurrentBudget || updatesTargetBudget;
    if (current.parentId === null && updatesBudget) {
      const children = await connection.query(
        "SELECT id FROM budget_categories WHERE parent_id = $1 LIMIT 1",
        [categoryId]
      );
      if (children.rows[0]) {
        throw new ValidationError(
          "Budget amounts for a category with subcategories are calculated automatically."
        );
      }
    }
    const nextKind = updates.kind ?? current.kind;
    const nextParentId = updates.parent_id === undefined ? current.parentId : updates.parent_id;
    if (nextParentId !== null) {
      await validateCategoryParent(connection, nextParentId, nextKind, categoryId);
    }
    const now = timestamp();
    if (fields.length) {
      const columnMap: Record<string, string> = {};
      const assignments = fields.map((key, index) => `${columnMap[key] || key} = $${index + 1}`).join(", ");
      const values = fields.map((key) => updates[key as keyof typeof updates]);
      await connection.query(`UPDATE budget_categories SET ${assignments}, updated_at = $${values.length + 1} WHERE id = $${values.length + 2}`, [...values, now, categoryId]);
    }
    if (updatesCurrentBudget) {
      const nextCurrentPlan = normalizeCategoryPlanInput({
        budgetAmountRappen: updates.budget_amount,
        budgetFrequency: updates.budget_frequency,
        monthlyBudgetRappen: updates.monthly_budget,
        yearlyBudgetRappen: updates.yearly_budget
      }, rowToCategoryPlan(currentRow));
      await connection.query(
        `UPDATE budget_categories
         SET budget_amount_rappen = $1,
             budget_frequency = $2,
             monthly_budget_rappen = $3,
             yearly_budget_rappen = $4,
             updated_at = $5
         WHERE id = $6`,
        [
          nextCurrentPlan.budgetAmountRappen,
          nextCurrentPlan.budgetFrequency,
          nextCurrentPlan.monthlyBudgetRappen,
          nextCurrentPlan.yearlyBudgetRappen,
          now,
          categoryId
        ]
      );
      await connection.query(
        `INSERT INTO budget_category_plans
           (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
         VALUES ($1, 'current', $2, $3, $4, $5, $6, $6)
         ON CONFLICT (category_id, scenario)
         DO UPDATE SET
           budget_amount_rappen = $2,
           budget_frequency = $3,
           monthly_budget_rappen = $4,
           yearly_budget_rappen = $5,
           updated_at = $6`,
        [
          categoryId,
          nextCurrentPlan.budgetAmountRappen,
          nextCurrentPlan.budgetFrequency,
          nextCurrentPlan.monthlyBudgetRappen,
          nextCurrentPlan.yearlyBudgetRappen,
          now
        ]
      );
    }
    if (updatesTargetBudget) {
      const targetResult = await connection.query(
        "SELECT * FROM budget_category_plans WHERE category_id = $1 AND scenario = 'target'",
        [categoryId]
      );
      const nextTargetPlan = normalizeCategoryPlanInput({
        budgetAmountRappen: updates.target_budget_amount,
        budgetFrequency: updates.target_budget_frequency,
        monthlyBudgetRappen: updates.target_monthly_budget,
        yearlyBudgetRappen: updates.target_yearly_budget
      }, targetResult.rows[0] ? rowToCategoryPlan(targetResult.rows[0]) : rowToCategoryPlan(currentRow));
      await connection.query(
        `INSERT INTO budget_category_plans
           (category_id, scenario, budget_amount_rappen, budget_frequency, monthly_budget_rappen, yearly_budget_rappen, created_at, updated_at)
         VALUES ($1, 'target', $2, $3, $4, $5, $6, $6)
         ON CONFLICT (category_id, scenario)
         DO UPDATE SET
           budget_amount_rappen = $2,
           budget_frequency = $3,
           monthly_budget_rappen = $4,
           yearly_budget_rappen = $5,
           updated_at = $6`,
        [
          categoryId,
          nextTargetPlan.budgetAmountRappen,
          nextTargetPlan.budgetFrequency,
          nextTargetPlan.monthlyBudgetRappen,
          nextTargetPlan.yearlyBudgetRappen,
          now
        ]
      );
    }
    await synchronizeParentCategoryBudgets(connection, [current.parentId, nextParentId], now);
    const result = await connection.query("SELECT * FROM budget_categories WHERE id = $1", [categoryId]);
    return result.rows[0] ? rowToCategory(result.rows[0]) : null;
  });
}

export async function deleteBudgetCategory(categoryId: number): Promise<boolean> {
  await ensureBudgetReady();
  return withTransaction(async (connection) => {
    const current = await getCategoryMeta(connection, categoryId);
    const children = await connection.query("SELECT id FROM budget_categories WHERE parent_id = $1 LIMIT 1", [categoryId]);
    const transactions = await connection.query("SELECT id FROM budget_transactions WHERE category_id = $1 LIMIT 1", [categoryId]);
    const items = await connection.query("SELECT id FROM budget_items WHERE category_id = $1 LIMIT 1", [categoryId]);
    if (children.rows[0] || transactions.rows[0] || items.rows[0]) throw new ValidationError("Category is in use and cannot be deleted.");
    const deleted = await connection.query("DELETE FROM budget_categories WHERE id = $1", [categoryId]);
    if ((deleted.rowCount || 0) > 0) {
      await synchronizeParentCategoryBudgets(connection, [current?.parentId]);
    }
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
    const accountEntryType = await accountEntryTypeForCategory(
      connection, item.category_id, item.account_id, item.account_entry_type
    );
    const created = await connection.query(
      `INSERT INTO budget_items (name, category_id, account_id, account_entry_type, amount_rappen, frequency, due_day, due_month, start_date, end_date, payment_method, auto_book, is_active, notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15) RETURNING *`,
      [item.name, item.category_id, item.account_id, accountEntryType, item.amount, item.frequency, item.due_day, item.due_month, item.start_date, item.end_date, item.payment_method, item.auto_book, item.is_active, item.notes, now]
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
    const mergedAccountId =
      updates.account_id === undefined ? (existing.rows[0].account_id == null ? null : asNumber(existing.rows[0].account_id)) : updates.account_id;
    const mergedAccountEntryType =
      updates.account_entry_type === undefined ? (existing.rows[0].account_entry_type == null ? null : String(existing.rows[0].account_entry_type) as BudgetAccountEntryType) : updates.account_entry_type;
    const accountEntryType = await accountEntryTypeForCategory(
      connection,
      updates.category_id ?? asNumber(existing.rows[0].category_id), mergedAccountId, mergedAccountEntryType
    );
    if (accountEntryType !== mergedAccountEntryType) updates.account_entry_type = accountEntryType;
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
                 account_id = $4,
                 account_entry_type = $5,
                 merchant = $6,
                 payment_method = $7,
                 description = $6,
                 status = $8,
                 updated_at = $9
             WHERE id = $10`,
            [
              occurrenceDate,
              item.amountRappen,
              item.categoryId,
              item.accountId,
              item.accountEntryType,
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
        `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, account_id, account_entry_type, budget_item_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, receipt_id, occurrence_key, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'recurring', $7, '', $9, TRUE, FALSE, NULL, $10, $11, $11)`,
        [
          occurrenceDate,
          item.amountRappen,
          item.categoryId,
          item.accountId,
          item.accountEntryType,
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
    const accountEntryType = await accountEntryTypeForCategory(
      connection, transaction.category_id, transaction.account_id, transaction.account_entry_type
    );
    const created = await connection.query(
      `INSERT INTO budget_transactions (occurred_on, amount_rappen, category_id, account_id, account_entry_type, budget_item_id, merchant, payment_method, source, description, notes, status, is_budget_relevant, is_tax_relevant, receipt_id, occurrence_key, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11, $12, $13, NULL, NULL, $14, $14) RETURNING *`,
      [transaction.date, transaction.amount, transaction.category_id, transaction.account_id, accountEntryType, transaction.merchant, transaction.payment_method, transaction.source, transaction.description, transaction.notes, transaction.status, transaction.is_budget_relevant, transaction.is_tax_relevant, now]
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
    const existing = await connection.query("SELECT * FROM budget_transactions WHERE id = $1", [transactionId]);
    if (!existing.rows[0]) return null;
    const mergedAccountId =
      updates.account_id === undefined ? (existing.rows[0].account_id == null ? null : asNumber(existing.rows[0].account_id)) : updates.account_id;
    const mergedAccountEntryType =
      updates.account_entry_type === undefined ? (existing.rows[0].account_entry_type == null ? null : String(existing.rows[0].account_entry_type) as BudgetAccountEntryType) : updates.account_entry_type;
    const accountEntryType = await accountEntryTypeForCategory(
      connection,
      updates.category_id ?? asNumber(existing.rows[0].category_id), mergedAccountId, mergedAccountEntryType
    );
    if (accountEntryType !== mergedAccountEntryType) updates.account_entry_type = accountEntryType;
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

export async function fetchBudgetAccounts(): Promise<BudgetAccount[]> {
  await ensureBudgetReady();
  const [accounts, transactions] = await Promise.all([
    queryDatabase("SELECT * FROM budget_accounts ORDER BY LOWER(name) ASC"),
    queryDatabase("SELECT account_id, account_entry_type, amount_rappen FROM budget_transactions WHERE status = 'paid' AND account_id IS NOT NULL")
  ]);
  const movements = new Map<number, number>();
  for (const transaction of transactions.rows) {
    const accountId = asNumber(transaction.account_id);
    const direction = String(transaction.account_entry_type);
    const amount = asNumber(transaction.amount_rappen);
    movements.set(accountId, (movements.get(accountId) || 0) + (direction === "credit" ? amount : direction === "debit" ? -amount : 0));
  }
  return accounts.rows.map((row) => rowToAccount({
    ...row,
    current_rappen: asNumber(row.initial_rappen) + (movements.get(asNumber(row.id)) || 0)
  }));
}

export async function createBudgetAccount(payload: unknown): Promise<BudgetAccount> {
  await ensureBudgetReady();
  const account = normalizeAccount(payload) as AccountPayload;
  const now = timestamp();
  const result = await queryDatabase(
    `INSERT INTO budget_accounts (name, initial_rappen, notes, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $4) RETURNING *`,
    [account.name, account.initial_amount, account.notes, now]
  );
  return rowToAccount(result.rows[0]!);
}

export async function updateBudgetAccount(accountId: number, payload: unknown): Promise<BudgetAccount | null> {
  await ensureBudgetReady();
  const updates = normalizeAccount(payload, true);
  if (!Object.keys(updates).length) throw new ValidationError("Provide at least one field to update.");
  const columnMap: Record<string, string> = { initial_amount: "initial_rappen" };
  const columns = Object.keys(updates).map((key) => columnMap[key] || key);
  const values = Object.keys(updates).map((key) => updates[key as keyof typeof updates]);
  const updated = await queryDatabase(
    `UPDATE budget_accounts
     SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(", ")}, updated_at = $${values.length + 1}
     WHERE id = $${values.length + 2}
     RETURNING *`,
    [...values, timestamp(), accountId]
  );
  if (!updated.rows[0]) return null;
  return (await fetchBudgetAccounts()).find((account) => account.id === accountId) || null;
}

export async function deleteBudgetAccount(accountId: number): Promise<boolean> {
  await ensureBudgetReady();
  return withTransaction(async (connection) => {
    const linkedRule = await connection.query("SELECT id FROM budget_items WHERE account_id = $1 LIMIT 1", [accountId]);
    const linkedTransaction = await connection.query("SELECT id FROM budget_transactions WHERE account_id = $1 LIMIT 1", [accountId]);
    if (linkedRule.rows[0] || linkedTransaction.rows[0]) {
      throw new ValidationError("A budget account with linked rules or transactions cannot be deleted.");
    }
    const deleted = await connection.query("DELETE FROM budget_accounts WHERE id = $1", [accountId]);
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
  rejectUnexpected(input, ["amount", "date", "category_id", "notes"]);
  const amount = toRappen(input.amount, "amount");
  const date = parseDate(input.date ?? today(), "date")!;
  const categoryId = parsePositiveInteger(input.category_id, "category_id");
  const notes = cleanText(input.notes || "", "notes", { maxLength: 800 });
  return withTransaction(async (connection) => {
    const current = await connection.query("SELECT * FROM budget_creditors WHERE id = $1", [creditorId]);
    const creditor = current.rows[0];
    if (!creditor) return null;
    if (amount > asNumber(creditor.open_rappen)) throw new ValidationError("Payment cannot exceed the outstanding amount.");
    await categoryExists(connection, categoryId);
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
  const target = group === "health" ? "Medicine" : group === "household" ? "Cleaning supplies / household" : group === "food" ? "Supermarket" : "Groceries & Household";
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
       VALUES ($1, $2, $3, $4, $5, 'receipt_ocr', 'Receipt', $6, 'paid', TRUE, FALSE, $7, $8, $8) RETURNING *`,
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
  const [categoriesResult, planResult, transactionResult, goals, accounts, creditors] = await Promise.all([
    queryDatabase("SELECT * FROM budget_categories WHERE active = TRUE ORDER BY sort_order ASC, LOWER(name) ASC"),
    queryDatabase(
      `SELECT c.id, c.monthly_budget_rappen, c.yearly_budget_rappen, COALESCE(p.budget_frequency, c.budget_frequency) AS plan_budget_frequency, COALESCE(p.monthly_budget_rappen, c.monthly_budget_rappen) AS plan_monthly_rappen, COALESCE(p.yearly_budget_rappen, c.yearly_budget_rappen) AS plan_yearly_rappen FROM budget_categories c LEFT JOIN budget_category_plans p ON p.category_id = c.id AND p.scenario = $1`,
      [scenario]
    ),
    queryDatabase(
      `SELECT t.*, c.name AS category_name, c.kind AS category_kind, i.frequency AS budget_item_frequency
       FROM budget_transactions t
       JOIN budget_categories c ON c.id = t.category_id
       LEFT JOIN budget_items i ON i.id = t.budget_item_id
       WHERE t.occurred_on >= $1 AND t.occurred_on <= $2 AND t.status <> 'cancelled'
       ORDER BY t.occurred_on DESC, t.id DESC`,
      [period.startDate, period.endDate]
    ),
    fetchBudgetGoals(),
    fetchBudgetAccounts(),
    fetchBudgetCreditors()
  ]);
  const categories = categoriesResult.rows.map(rowToCategory);
  const plans = new Map(planResult.rows.map((row) => [asNumber(row.id), asNumber(row.plan_monthly_rappen) + Math.round(asNumber(row.plan_yearly_rappen) / 12)]));
  const yearlyCategoryIds = new Set(
    planResult.rows
      .filter((row) => String(row.plan_budget_frequency) === "yearly")
      .map((row) => asNumber(row.id))
  );
  const rootFor = new Map<number, number>();
  for (const category of categories) rootFor.set(category.id, category.parentId ?? category.id);
  const roots = categories.filter((category) => category.parentId === null);
  const subcategoriesByParent = new Map<number, BudgetCategory[]>();
  for (const category of categories) {
    if (category.parentId === null) continue;
    const siblings = subcategoriesByParent.get(category.parentId) || [];
    siblings.push(category);
    subcategoriesByParent.set(category.parentId, siblings);
  }
  const transactions = transactionResult.rows.map(rowToTransaction);
  const plannedByCategory = new Map<number, number>();
  const actualByCategory = new Map<number, number>();
  const plannedByRoot = new Map<number, number>();
  const actualByRoot = new Map<number, number>();
  const plannedTransferByAccount = new Map<number, number>();
  let fixedPlannedRappen = 0;
  let plannedRevenueRappen = 0;
  let actualRevenueRappen = 0;
  for (const [index, transaction] of transactions.entries()) {
    const rootId = rootFor.get(transaction.categoryId) ?? transaction.categoryId;
    if (
      transaction.source === "recurring" &&
      transaction.isBudgetRelevant &&
      transaction.accountId !== null &&
      transaction.accountEntryType === "credit"
    ) {
      plannedTransferByAccount.set(
        transaction.accountId,
        (plannedTransferByAccount.get(transaction.accountId) || 0) + transaction.amountRappen
      );
    }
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
    if (transaction.status === "planned" && transaction.isBudgetRelevant) {
      plannedByCategory.set(transaction.categoryId, (plannedByCategory.get(transaction.categoryId) || 0) + transaction.amountRappen);
      plannedByRoot.set(rootId, (plannedByRoot.get(rootId) || 0) + transaction.amountRappen);
    }
    const isAnnualSettlement =
      yearlyCategoryIds.has(transaction.categoryId) &&
      transaction.accountEntryType !== "credit" &&
      (transaction.source !== "recurring" || String(transactionResult.rows[index]?.budget_item_frequency) === "yearly");
    // Reserve-account credits stay visible in their monthly budget. Only the eventual
    // yearly invoice settlement is deferred to the annual variance.
    if (transaction.status === "paid" && transaction.isBudgetRelevant && !isAnnualSettlement) {
      actualByCategory.set(transaction.categoryId, (actualByCategory.get(transaction.categoryId) || 0) + transaction.amountRappen);
      actualByRoot.set(rootId, (actualByRoot.get(rootId) || 0) + transaction.amountRappen);
    }
  }
  const buildSummary = (category: BudgetCategory, actual: number, planned: number): BudgetCategorySummary => {
    const budget = plans.get(category.id) || 0;
    const progress = budget ? Math.round((actual / budget) * 1000) / 10 : 0;
    return {
      categoryId: category.id,
      categoryName: category.name,
      budgetRappen: budget,
      monthlyBudgetRappen: budget,
      plannedRappen: planned,
      actualRappen: actual,
      remainingRappen: budget - actual,
      progressPercent: progress,
      tone: budget === 0 ? "neutral" : progress < 80 ? "green" : progress <= 100 ? "yellow" : "red",
      subcategories: []
    };
  };
  const summaries: BudgetCategorySummary[] = roots.filter((root) => root.kind !== "income").map((root) => ({
    ...buildSummary(root, actualByRoot.get(root.id) || 0, plannedByRoot.get(root.id) || 0),
    subcategories: (subcategoriesByParent.get(root.id) || [])
      .filter((category) => category.kind !== "income")
      .map((category) => buildSummary(category, actualByCategory.get(category.id) || 0, plannedByCategory.get(category.id) || 0))
  }));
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
    accounts: accounts.map((account) => ({
      ...account,
      plannedTransferRappen: plannedTransferByAccount.get(account.id) || 0
    })),
    creditors,
    recentTransactions: transactions.slice(0, 8)
  };
}

function summarizeYearMonth(dashboard: BudgetDashboard): BudgetYearMonthSummary {
  return {
    month: dashboard.month,
    periodStart: dashboard.periodStart,
    periodEnd: dashboard.periodEnd,
    safeIncomeRappen: dashboard.safeIncomeRappen,
    plannedRevenueRappen: dashboard.plannedRevenueRappen,
    actualRevenueRappen: dashboard.actualRevenueRappen,
    plannedBudgetRappen: dashboard.plannedBudgetRappen,
    fixedPlannedRappen: dashboard.fixedPlannedRappen,
    spentRappen: dashboard.spentRappen,
    budgetRemainingRappen: dashboard.budgetRemainingRappen,
    unallocatedRappen: dashboard.unallocatedRappen,
    budgetProgressPercent: dashboard.budgetProgressPercent,
    actualBalanceRappen: dashboard.actualBalanceRappen
  };
}

function emptyCategorySummary(summary: BudgetCategorySummary): BudgetCategorySummary {
  return {
    ...summary,
    budgetRappen: 0,
    plannedRappen: 0,
    actualRappen: 0,
    remainingRappen: 0,
    progressPercent: 0,
    tone: "neutral",
    subcategories: summary.subcategories.map(emptyCategorySummary)
  };
}

function addCategorySummary(target: BudgetCategorySummary, source: BudgetCategorySummary): void {
  target.budgetRappen += source.budgetRappen;
  target.plannedRappen += source.plannedRappen;
  target.actualRappen += source.actualRappen;
  target.remainingRappen += source.remainingRappen;
  const subcategoriesById = new Map(target.subcategories.map((summary) => [summary.categoryId, summary]));
  for (const sourceSubcategory of source.subcategories) {
    const targetSubcategory = subcategoriesById.get(sourceSubcategory.categoryId);
    if (targetSubcategory) {
      addCategorySummary(targetSubcategory, sourceSubcategory);
    } else {
      const created = emptyCategorySummary(sourceSubcategory);
      addCategorySummary(created, sourceSubcategory);
      target.subcategories.push(created);
      subcategoriesById.set(created.categoryId, created);
    }
  }
}

function categoryTone(budgetRappen: number, progressPercent: number): BudgetCategorySummary["tone"] {
  if (budgetRappen === 0) return "neutral";
  if (progressPercent < 80) return "green";
  return progressPercent <= 100 ? "yellow" : "red";
}

function finalizeCategorySummary(summary: BudgetCategorySummary): BudgetCategorySummary {
  const progressPercent = summary.budgetRappen
    ? Math.round((summary.actualRappen / summary.budgetRappen) * 1000) / 10
    : 0;
  return {
    ...summary,
    remainingRappen: summary.budgetRappen - summary.actualRappen,
    progressPercent,
    tone: categoryTone(summary.budgetRappen, progressPercent),
    subcategories: summary.subcategories.map(finalizeCategorySummary)
  };
}

function findCategorySummary(
  summaries: BudgetCategorySummary[],
  categoryId: number
): { root: BudgetCategorySummary; category: BudgetCategorySummary } | null {
  for (const root of summaries) {
    if (root.categoryId === categoryId) return { root, category: root };
    const subcategory = root.subcategories.find((summary) => summary.categoryId === categoryId);
    if (subcategory) return { root, category: subcategory };
  }
  return null;
}

export async function getBudgetYearOverview(
  yearValue?: string | null,
  scenario: BudgetScenario = "current",
  startMonthValue?: string | null
): Promise<BudgetYearOverview> {
  await ensureBudgetReady();
  const year = parseYear(yearValue);
  const startMonth = startMonthValue == null || startMonthValue === ""
    ? await getBudgetOverviewStartMonth()
    : parseYearStartMonth(startMonthValue);
  if (!["current", "target"].includes(scenario)) throw new ValidationError("scenario must be current or target.");
  const dashboards = await Promise.all(
    Array.from({ length: 13 - startMonth }, (_, index) =>
      getBudgetDashboard(`${year}-${String(startMonth + index).padStart(2, "0")}`, scenario)
    )
  );
  const months = dashboards.map(summarizeYearMonth);
  const categorySummaries: BudgetCategorySummary[] = [];
  const categoriesById = new Map<number, BudgetCategorySummary>();
  for (const dashboard of dashboards) {
    for (const sourceSummary of dashboard.categories) {
      let targetSummary = categoriesById.get(sourceSummary.categoryId);
      if (!targetSummary) {
        targetSummary = emptyCategorySummary(sourceSummary);
        categorySummaries.push(targetSummary);
        categoriesById.set(sourceSummary.categoryId, targetSummary);
      }
      addCategorySummary(targetSummary, sourceSummary);
    }
  }
  const annualPlanResult = await queryDatabase<{
    id: number;
    plan_budget_amount_rappen: number;
    plan_budget_frequency: string;
  }>(
    `SELECT c.id,
            COALESCE(p.budget_amount_rappen, c.budget_amount_rappen) AS plan_budget_amount_rappen,
            COALESCE(p.budget_frequency, c.budget_frequency) AS plan_budget_frequency
     FROM budget_categories c
     LEFT JOIN budget_category_plans p ON p.category_id = c.id AND p.scenario = $1
     WHERE c.active = TRUE
       AND c.kind <> 'income'`,
    [scenario]
  );
  let annualBudgetAdjustmentRappen = 0;
  for (const row of annualPlanResult.rows) {
    if (String(row.plan_budget_frequency) !== "yearly") continue;
    const summary = findCategorySummary(categorySummaries, asNumber(row.id));
    if (!summary) continue;
    const fullYearBudgetRappen = asNumber(row.plan_budget_amount_rappen);
    const adjustment = fullYearBudgetRappen - summary.category.budgetRappen;
    summary.category.budgetRappen = fullYearBudgetRappen;
    if (summary.category !== summary.root) summary.root.budgetRappen += adjustment;
    annualBudgetAdjustmentRappen += adjustment;
  }
  const periodStart = dashboards[0]?.periodStart || `${year}-01-01`;
  const periodEnd = dashboards[dashboards.length - 1]?.periodEnd || `${year}-12-31`;
  const reserveCreditResult = await queryDatabase(
    `SELECT t.amount_rappen, t.category_id
     FROM budget_transactions t
     JOIN budget_categories c ON c.id = t.category_id
     WHERE t.occurred_on >= $1
       AND t.occurred_on <= $2
       AND t.status = 'paid'
       AND t.is_budget_relevant = TRUE
       AND c.kind <> 'income'
       AND t.account_id IS NOT NULL
       AND t.account_entry_type = 'credit'`,
    [periodStart, periodEnd]
  );
  let reserveCreditRappen = 0;
  for (const row of reserveCreditResult.rows) {
    const amount = asNumber(row.amount_rappen);
    reserveCreditRappen += amount;
    const summary = findCategorySummary(categorySummaries, asNumber(row.category_id));
    if (summary) {
      summary.category.actualRappen -= amount;
      if (summary.category !== summary.root) summary.root.actualRappen -= amount;
    }
  }
  const annualSettlementResult = await queryDatabase(
    `SELECT t.amount_rappen, t.category_id
     FROM budget_transactions t
     JOIN budget_categories c ON c.id = t.category_id
     LEFT JOIN budget_category_plans p ON p.category_id = c.id AND p.scenario = $1
     LEFT JOIN budget_items i ON i.id = t.budget_item_id
     WHERE t.occurred_on >= $2
       AND t.occurred_on <= $3
       AND t.status = 'paid'
       AND t.is_budget_relevant = TRUE
       AND c.kind <> 'income'
       AND (t.account_id IS NULL OR t.account_entry_type <> 'credit')
       AND COALESCE(p.budget_frequency, c.budget_frequency) = 'yearly'
       AND (t.source <> 'recurring' OR i.frequency = 'yearly')`,
    [scenario, periodStart, periodEnd]
  );
  let annualSettlementRappen = 0;
  for (const row of annualSettlementResult.rows) {
    const summary = findCategorySummary(categorySummaries, asNumber(row.category_id));
    if (!summary) continue;
    const amount = asNumber(row.amount_rappen);
    summary.category.actualRappen += amount;
    if (summary.category !== summary.root) summary.root.actualRappen += amount;
    annualSettlementRappen += amount;
  }
  const safeIncomeRappen = months.reduce((sum, month) => sum + month.safeIncomeRappen, 0);
  const plannedRevenueRappen = months.reduce((sum, month) => sum + month.plannedRevenueRappen, 0);
  const actualRevenueRappen = months.reduce((sum, month) => sum + month.actualRevenueRappen, 0);
  const plannedBudgetRappen = months.reduce((sum, month) => sum + month.plannedBudgetRappen, 0)
    + annualBudgetAdjustmentRappen;
  const fixedPlannedRappen = months.reduce((sum, month) => sum + month.fixedPlannedRappen, 0);
  // Keep the per-month rows aligned with the monthly dashboard, where reserve funding is
  // visible. Exclude those credits only from the annual aggregate to avoid counting the
  // funding transfer and the eventual bill as two separate annual expenses.
  const spentRappen = months.reduce((sum, month) => sum + month.spentRappen, 0)
    - reserveCreditRappen
    + annualSettlementRappen;
  const budgetProgressPercent = plannedBudgetRappen
    ? Math.round((spentRappen / plannedBudgetRappen) * 1000) / 10
    : 0;
  return {
    year,
    startMonth,
    endMonth: 12,
    scenario,
    currency: CURRENCY,
    periodStart,
    periodEnd,
    safeIncomeRappen,
    plannedRevenueRappen,
    actualRevenueRappen,
    plannedBudgetRappen,
    fixedPlannedRappen,
    spentRappen,
    budgetRemainingRappen: plannedBudgetRappen - spentRappen,
    unallocatedRappen: safeIncomeRappen - plannedBudgetRappen,
    budgetProgressPercent,
    actualBalanceRappen: actualRevenueRappen - spentRappen,
    months,
    categories: categorySummaries.map(finalizeCategorySummary)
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
