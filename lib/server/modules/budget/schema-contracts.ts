import {
  defineSchemaTable,
  type MigrationSchemaContract
} from "@/lib/server/migration-schema";

export const BUDGET_SCHEMA_V1: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "budget_settings",
      {
        key: "text",
        value: "text",
        created_at: "text",
        updated_at: "text"
      },
      { primaryKey: ["key"] }
    ),
    defineSchemaTable(
      "budget_categories",
      {
        id: "integer",
        name: "text",
        parent_id: "integer",
        kind: "text",
        budget_amount_rappen: "integer",
        budget_frequency: "text",
        monthly_budget_rappen: "integer",
        yearly_budget_rappen: "integer",
        active: "boolean",
        sort_order: "integer",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          budget_amount_rappen: "0",
          budget_frequency: "'monthly'::text",
          monthly_budget_rappen: "0",
          yearly_budget_rappen: "0",
          active: "true",
          sort_order: "0"
        },
        nullable: ["parent_id"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_category_plans",
      {
        id: "integer",
        category_id: "integer",
        scenario: "text",
        budget_amount_rappen: "integer",
        budget_frequency: "text",
        monthly_budget_rappen: "integer",
        yearly_budget_rappen: "integer",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          budget_amount_rappen: "0",
          budget_frequency: "'monthly'::text",
          monthly_budget_rappen: "0",
          yearly_budget_rappen: "0"
        },
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_periods",
      {
        id: "integer",
        month_key: "text",
        start_date: "text",
        created_at: "text",
        updated_at: "text"
      },
      { defaults: { id: "@sequence" }, primaryKey: ["id"] }
    )
  ],
  foreignKeys: [
    {
      table: "budget_categories",
      column: "parent_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    },
    {
      table: "budget_category_plans",
      column: "category_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    }
  ],
  indexes: [
    {
      name: "idx_budget_category_plans_category_scenario",
      table: "budget_category_plans",
      unique: true,
      definitionIncludes: ["category_id", "scenario"]
    },
    {
      name: "idx_budget_periods_month_key",
      table: "budget_periods",
      unique: true,
      definitionIncludes: ["month_key"]
    }
  ]
};

export const BUDGET_SCHEMA_V2: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "budget_accounts",
      {
        id: "integer",
        name: "text",
        initial_rappen: "integer",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          initial_rappen: "0",
          notes: "''::text"
        },
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_items",
      {
        id: "integer",
        name: "text",
        category_id: "integer",
        account_id: "integer",
        account_entry_type: "text",
        amount_rappen: "integer",
        frequency: "text",
        due_day: "integer",
        due_month: "integer",
        start_date: "text",
        end_date: "text",
        payment_method: "text",
        auto_book: "boolean",
        is_active: "boolean",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          payment_method: "''::text",
          auto_book: "false",
          is_active: "true",
          notes: "''::text"
        },
        nullable: ["account_id", "account_entry_type", "due_day", "due_month", "end_date"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_receipts",
      {
        id: "integer",
        merchant: "text",
        receipt_date: "text",
        total_rappen: "integer",
        payment_method: "text",
        raw_text: "text",
        file_name: "text",
        ocr_confidence: "double precision",
        status: "text",
        transaction_id: "integer",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          merchant: "''::text",
          payment_method: "''::text",
          raw_text: "''::text",
          file_name: "''::text",
          ocr_confidence: "0",
          status: "'uploaded'::text"
        },
        nullable: ["receipt_date", "total_rappen", "transaction_id"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_transactions",
      {
        id: "integer",
        occurred_on: "text",
        amount_rappen: "integer",
        category_id: "integer",
        account_id: "integer",
        account_entry_type: "text",
        budget_item_id: "integer",
        merchant: "text",
        payment_method: "text",
        source: "text",
        description: "text",
        notes: "text",
        status: "text",
        is_budget_relevant: "boolean",
        is_tax_relevant: "boolean",
        receipt_id: "integer",
        occurrence_key: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          merchant: "''::text",
          payment_method: "''::text",
          description: "''::text",
          notes: "''::text",
          status: "'planned'::text",
          is_budget_relevant: "true",
          is_tax_relevant: "false"
        },
        nullable: [
          "account_id",
          "account_entry_type",
          "budget_item_id",
          "receipt_id",
          "occurrence_key"
        ],
        primaryKey: ["id"]
      }
    )
  ],
  foreignKeys: [
    {
      table: "budget_items",
      column: "category_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    },
    {
      table: "budget_items",
      column: "account_id",
      referencedTable: "budget_accounts",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    },
    {
      table: "budget_transactions",
      column: "category_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    },
    {
      table: "budget_transactions",
      column: "account_id",
      referencedTable: "budget_accounts",
      referencedColumn: "id",
      deleteRule: "RESTRICT"
    },
    {
      table: "budget_transactions",
      column: "budget_item_id",
      referencedTable: "budget_items",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    },
    {
      table: "budget_transactions",
      column: "receipt_id",
      referencedTable: "budget_receipts",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    }
  ]
};

export const BUDGET_SCHEMA_V3: MigrationSchemaContract = {
  tables: [
    defineSchemaTable(
      "budget_goals",
      {
        id: "integer",
        name: "text",
        target_rappen: "integer",
        initial_rappen: "integer",
        target_date: "text",
        priority: "integer",
        funding_source: "text",
        status: "text",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          initial_rappen: "0",
          priority: "3",
          funding_source: "''::text",
          status: "'active'::text",
          notes: "''::text"
        },
        nullable: ["target_date"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_goal_contributions",
      {
        id: "integer",
        goal_id: "integer",
        transaction_id: "integer",
        amount_rappen: "integer",
        contributed_on: "text",
        notes: "text",
        created_at: "text"
      },
      {
        defaults: { id: "@sequence", notes: "''::text" },
        nullable: ["transaction_id"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_creditors",
      {
        id: "integer",
        name: "text",
        creditor_name: "text",
        original_rappen: "integer",
        open_rappen: "integer",
        monthly_payment_rappen: "integer",
        is_budgeted: "boolean",
        start_date: "text",
        status: "text",
        notes: "text",
        created_at: "text",
        updated_at: "text"
      },
      {
        defaults: {
          id: "@sequence",
          creditor_name: "''::text",
          is_budgeted: "false",
          status: "'open'::text",
          notes: "''::text"
        },
        nullable: ["monthly_payment_rappen", "start_date"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_creditor_payments",
      {
        id: "integer",
        creditor_id: "integer",
        transaction_id: "integer",
        amount_rappen: "integer",
        paid_on: "text",
        notes: "text",
        created_at: "text"
      },
      {
        defaults: { id: "@sequence", notes: "''::text" },
        nullable: ["transaction_id"],
        primaryKey: ["id"]
      }
    ),
    defineSchemaTable(
      "budget_receipt_line_items",
      {
        id: "integer",
        receipt_id: "integer",
        raw_text: "text",
        name: "text",
        quantity: "double precision",
        unit_price_rappen: "integer",
        total_price_rappen: "integer",
        suggested_category_id: "integer",
        confirmed_category_id: "integer",
        confidence: "double precision",
        is_food: "boolean",
        is_household: "boolean",
        is_health: "boolean",
        notes: "text"
      },
      {
        defaults: {
          id: "@sequence",
          raw_text: "''::text",
          name: "''::text",
          confidence: "0",
          is_food: "false",
          is_household: "false",
          is_health: "false",
          notes: "''::text"
        },
        nullable: [
          "quantity",
          "unit_price_rappen",
          "total_price_rappen",
          "suggested_category_id",
          "confirmed_category_id"
        ],
        primaryKey: ["id"]
      }
    )
  ],
  foreignKeys: [
    {
      table: "budget_goal_contributions",
      column: "goal_id",
      referencedTable: "budget_goals",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    },
    {
      table: "budget_goal_contributions",
      column: "transaction_id",
      referencedTable: "budget_transactions",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    },
    {
      table: "budget_creditor_payments",
      column: "creditor_id",
      referencedTable: "budget_creditors",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    },
    {
      table: "budget_creditor_payments",
      column: "transaction_id",
      referencedTable: "budget_transactions",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    },
    {
      table: "budget_receipt_line_items",
      column: "receipt_id",
      referencedTable: "budget_receipts",
      referencedColumn: "id",
      deleteRule: "CASCADE"
    },
    {
      table: "budget_receipt_line_items",
      column: "suggested_category_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    },
    {
      table: "budget_receipt_line_items",
      column: "confirmed_category_id",
      referencedTable: "budget_categories",
      referencedColumn: "id",
      deleteRule: "SET NULL"
    }
  ],
  indexes: [
    {
      name: "idx_budget_transactions_occurrence_key",
      table: "budget_transactions",
      unique: true,
      definitionIncludes: ["occurrence_key"]
    },
    {
      name: "idx_budget_transactions_month",
      table: "budget_transactions",
      unique: false,
      definitionIncludes: ["occurred_on"]
    }
  ]
};
