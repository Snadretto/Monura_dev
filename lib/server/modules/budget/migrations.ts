import { BUDGET_HOUSEHOLD_MIGRATION } from "@/lib/server/modules/budget/household-migration";
import { defineSqlMigration } from "@/lib/server/module-migration";
import { withSchemaVerification } from "@/lib/server/migration-schema";
import type { DatabaseExecutor } from "@/lib/server/db";
import {
  applyBudgetDataMigrationV4,
  BUDGET_DATA_MIGRATION_V4_PAYLOAD
} from "@/lib/server/modules/budget/data-migration-v4";
import {
  BUDGET_SCHEMA_V1,
  BUDGET_SCHEMA_V2,
  BUDGET_SCHEMA_V3
} from "@/lib/server/modules/budget/schema-contracts";

export const BUDGET_OWNED_TABLES = [
  "budget_receipt_line_items",
  "budget_goal_contributions",
  "budget_creditor_payments",
  "budget_transactions",
  "budget_receipts",
  "budget_creditors",
  "budget_goals",
  "budget_items",
  "budget_accounts",
  "budget_category_plans",
  "budget_periods",
  "budget_categories",
  "budget_settings"
] as const;

export const BUDGET_MIGRATIONS = [
  withSchemaVerification(defineSqlMigration({
    version: 1,
    name: "create-budget-foundation",
    checksum: "55ffb71e95a39e3c23c1d58df566c3c4445558570ef642917c6b2b84a79dde5f",
    statements: [
      `
        CREATE TABLE IF NOT EXISTS budget_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_categories (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          parent_id INTEGER REFERENCES budget_categories(id) ON DELETE RESTRICT,
          kind TEXT NOT NULL,
          budget_amount_rappen INTEGER NOT NULL DEFAULT 0,
          budget_frequency TEXT NOT NULL DEFAULT 'monthly',
          monthly_budget_rappen INTEGER NOT NULL DEFAULT 0,
          yearly_budget_rappen INTEGER NOT NULL DEFAULT 0,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_category_plans (
          id SERIAL PRIMARY KEY,
          category_id INTEGER NOT NULL REFERENCES budget_categories(id) ON DELETE CASCADE,
          scenario TEXT NOT NULL,
          budget_amount_rappen INTEGER NOT NULL DEFAULT 0,
          budget_frequency TEXT NOT NULL DEFAULT 'monthly',
          monthly_budget_rappen INTEGER NOT NULL DEFAULT 0,
          yearly_budget_rappen INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        ALTER TABLE budget_categories
        ADD COLUMN IF NOT EXISTS budget_amount_rappen INTEGER NOT NULL DEFAULT 0
      `,
      `
        ALTER TABLE budget_categories
        ADD COLUMN IF NOT EXISTS budget_frequency TEXT NOT NULL DEFAULT 'monthly'
      `,
      `
        ALTER TABLE budget_category_plans
        ADD COLUMN IF NOT EXISTS budget_amount_rappen INTEGER NOT NULL DEFAULT 0
      `,
      `
        ALTER TABLE budget_category_plans
        ADD COLUMN IF NOT EXISTS budget_frequency TEXT NOT NULL DEFAULT 'monthly'
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_periods (
          id SERIAL PRIMARY KEY,
          month_key TEXT NOT NULL,
          start_date TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_category_plans_category_scenario
        ON budget_category_plans(category_id, scenario)
      `,
      `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_periods_month_key
        ON budget_periods(month_key)
      `
    ]
  }), "budget@1", BUDGET_SCHEMA_V1),
  withSchemaVerification(defineSqlMigration({
    version: 2,
    name: "create-budget-transaction-schema",
    checksum: "8df235dd2843a6be88d4286fe0644a0f57436c682029526649e0e13898522cc4",
    statements: [
      `
        CREATE TABLE IF NOT EXISTS budget_accounts (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          initial_rappen INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_items (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          category_id INTEGER NOT NULL REFERENCES budget_categories(id) ON DELETE RESTRICT,
          account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT,
          account_entry_type TEXT,
          amount_rappen INTEGER NOT NULL,
          frequency TEXT NOT NULL,
          due_day INTEGER,
          due_month INTEGER,
          start_date TEXT NOT NULL,
          end_date TEXT,
          payment_method TEXT NOT NULL DEFAULT '',
          auto_book BOOLEAN NOT NULL DEFAULT FALSE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        ALTER TABLE budget_items
        ADD COLUMN IF NOT EXISTS auto_book BOOLEAN NOT NULL DEFAULT FALSE
      `,
      `
        ALTER TABLE budget_items
        ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT
      `,
      `
        ALTER TABLE budget_items
        ADD COLUMN IF NOT EXISTS account_entry_type TEXT
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_receipts (
          id SERIAL PRIMARY KEY,
          merchant TEXT NOT NULL DEFAULT '',
          receipt_date TEXT,
          total_rappen INTEGER,
          payment_method TEXT NOT NULL DEFAULT '',
          raw_text TEXT NOT NULL DEFAULT '',
          file_name TEXT NOT NULL DEFAULT '',
          ocr_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'uploaded',
          transaction_id INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_transactions (
          id SERIAL PRIMARY KEY,
          occurred_on TEXT NOT NULL,
          amount_rappen INTEGER NOT NULL,
          category_id INTEGER NOT NULL REFERENCES budget_categories(id) ON DELETE RESTRICT,
          account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT,
          account_entry_type TEXT,
          budget_item_id INTEGER REFERENCES budget_items(id) ON DELETE SET NULL,
          merchant TEXT NOT NULL DEFAULT '',
          payment_method TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'planned',
          is_budget_relevant BOOLEAN NOT NULL DEFAULT TRUE,
          is_tax_relevant BOOLEAN NOT NULL DEFAULT FALSE,
          receipt_id INTEGER REFERENCES budget_receipts(id) ON DELETE SET NULL,
          occurrence_key TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        ALTER TABLE budget_transactions
        ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT
      `,
      `
        ALTER TABLE budget_transactions
        ADD COLUMN IF NOT EXISTS account_entry_type TEXT
      `
    ]
  }), "budget@2", BUDGET_SCHEMA_V2),
  withSchemaVerification(defineSqlMigration({
    version: 3,
    name: "create-budget-supporting-schema",
    checksum: "8be8719bfd54714e8509c96e1d137d0c913d6df837196e9470adad393d69d442",
    statements: [
      `
        CREATE TABLE IF NOT EXISTS budget_goals (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          target_rappen INTEGER NOT NULL,
          initial_rappen INTEGER NOT NULL DEFAULT 0,
          target_date TEXT,
          priority INTEGER NOT NULL DEFAULT 3,
          funding_source TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_goal_contributions (
          id SERIAL PRIMARY KEY,
          goal_id INTEGER NOT NULL REFERENCES budget_goals(id) ON DELETE CASCADE,
          transaction_id INTEGER REFERENCES budget_transactions(id) ON DELETE SET NULL,
          amount_rappen INTEGER NOT NULL,
          contributed_on TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_creditors (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          creditor_name TEXT NOT NULL DEFAULT '',
          original_rappen INTEGER NOT NULL,
          open_rappen INTEGER NOT NULL,
          monthly_payment_rappen INTEGER,
          is_budgeted BOOLEAN NOT NULL DEFAULT FALSE,
          start_date TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_creditor_payments (
          id SERIAL PRIMARY KEY,
          creditor_id INTEGER NOT NULL REFERENCES budget_creditors(id) ON DELETE CASCADE,
          transaction_id INTEGER REFERENCES budget_transactions(id) ON DELETE SET NULL,
          amount_rappen INTEGER NOT NULL,
          paid_on TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS budget_receipt_line_items (
          id SERIAL PRIMARY KEY,
          receipt_id INTEGER NOT NULL REFERENCES budget_receipts(id) ON DELETE CASCADE,
          raw_text TEXT NOT NULL DEFAULT '',
          name TEXT NOT NULL DEFAULT '',
          quantity DOUBLE PRECISION,
          unit_price_rappen INTEGER,
          total_price_rappen INTEGER,
          suggested_category_id INTEGER REFERENCES budget_categories(id) ON DELETE SET NULL,
          confirmed_category_id INTEGER REFERENCES budget_categories(id) ON DELETE SET NULL,
          confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
          is_food BOOLEAN NOT NULL DEFAULT FALSE,
          is_household BOOLEAN NOT NULL DEFAULT FALSE,
          is_health BOOLEAN NOT NULL DEFAULT FALSE,
          notes TEXT NOT NULL DEFAULT ''
        )
      `,
      `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_transactions_occurrence_key
        ON budget_transactions(occurrence_key)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_budget_transactions_month
        ON budget_transactions(occurred_on)
      `
    ]
  }), "budget@3", BUDGET_SCHEMA_V3),
  {
    version: 4,
    name: "adopt-budget-data-migrations",
    checksum: "12b9cf40dc76812580ee1b6a4a710e58d9bded9d3373459ac8b9b45cf97ea3ef",
    payload: BUDGET_DATA_MIGRATION_V4_PAYLOAD,
    async up(database: DatabaseExecutor) {
      await applyBudgetDataMigrationV4(database);
    }
  },
  BUDGET_HOUSEHOLD_MIGRATION
] as const;
