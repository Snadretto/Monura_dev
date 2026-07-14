import { Pool, type PoolConfig, type QueryResultRow } from "pg";

import {
  DB_CONNECT_TIMEOUT,
  DB_DSN,
  DB_HOST,
  DB_NAME,
  DB_PASSWORD,
  DB_PORT,
  DB_SSLMODE,
  DB_USER
} from "@/lib/server/config";

export type DatabaseRow = QueryResultRow & Record<string, unknown>;

export type DatabaseQueryResult<T extends DatabaseRow = DatabaseRow> = {
  rows: T[];
  rowCount: number | null;
};

export type DatabaseExecutor = {
  query<T extends DatabaseRow = DatabaseRow>(
    text: string,
    params?: readonly unknown[]
  ): Promise<DatabaseQueryResult<T>>;
};

export type DatabaseConnection = DatabaseExecutor & {
  release(): void;
};

export type DatabasePool = DatabaseExecutor & {
  connect(): Promise<DatabaseConnection>;
};

let databasePoolOverride: DatabasePool | null = null;
let databasePoolSingleton: DatabasePool | null = null;
let databaseReadyPromise: Promise<void> | null = null;

function databaseSslConfig(mode: string): PoolConfig["ssl"] {
  if (mode === "disable") {
    return false;
  }
  if (mode === "verify-full") {
    return {
      rejectUnauthorized: true
    };
  }

  throw new Error('MONURA_DB_SSLMODE must be either "disable" or "verify-full".');
}

function validateDatabaseDsn(dsn: string): void {
  let parsed: URL;
  try {
    parsed = new URL(dsn);
  } catch {
    throw new Error("MONURA_DB_DSN must be a valid PostgreSQL URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("MONURA_DB_DSN must use the postgres: or postgresql: scheme.");
  }

  const sslMode = parsed.searchParams.get("sslmode")?.trim().toLowerCase();
  if (sslMode && sslMode !== "disable" && sslMode !== "verify-full") {
    throw new Error('MONURA_DB_DSN sslmode must be either "disable" or "verify-full".');
  }

  const legacySsl = parsed.searchParams.get("ssl")?.trim().toLowerCase();
  if (legacySsl === "no-verify" || legacySsl === "0" || legacySsl === "false") {
    throw new Error(
      'MONURA_DB_DSN must use sslmode=disable for local connections or sslmode=verify-full.'
    );
  }
}

export function buildDatabasePoolConfig(
  dsn = DB_DSN,
  sslMode = DB_SSLMODE
): PoolConfig {
  if (dsn) {
    validateDatabaseDsn(dsn);
    const dsnSslMode = new URL(dsn).searchParams.get("sslmode")?.trim().toLowerCase();

    return {
      connectionString: dsn,
      connectionTimeoutMillis: DB_CONNECT_TIMEOUT * 1000,
      ssl: dsnSslMode ? undefined : databaseSslConfig(sslMode)
    };
  }

  return {
    host: DB_HOST,
    port: DB_PORT,
    database: DB_NAME,
    user: DB_USER,
    password: DB_PASSWORD,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT * 1000,
    ssl: databaseSslConfig(sslMode)
  };
}

function createPool(): DatabasePool {
  return new Pool(buildDatabasePoolConfig());
}

export function getDatabasePool(): DatabasePool {
  if (databasePoolOverride) {
    return databasePoolOverride;
  }

  if (!databasePoolSingleton) {
    databasePoolSingleton = createPool();
  }

  return databasePoolSingleton;
}

export function setDatabasePoolForTesting(pool: DatabasePool | null): void {
  databasePoolOverride = pool;
  databaseReadyPromise = null;
}

export async function ensureDatabase(): Promise<void> {
  if (databaseReadyPromise) {
    return databaseReadyPromise;
  }

  databaseReadyPromise = initializeDatabase().catch((error) => {
    databaseReadyPromise = null;
    throw error;
  });

  return databaseReadyPromise;
}

async function initializeDatabase(): Promise<void> {
  const pool = getDatabasePool();
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      storage_zone TEXT NOT NULL,
      quantity DOUBLE PRECISION NOT NULL,
      unit TEXT NOT NULL,
      minimum_quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
      best_before TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS zones (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      floor TEXT NOT NULL DEFAULT '',
      room TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      acceptance_mode TEXT NOT NULL DEFAULT 'universal',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pantry_standard_items (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    ALTER TABLE zones
    ADD COLUMN IF NOT EXISTS acceptance_mode TEXT NOT NULL DEFAULT 'universal'
  `);
  await pool.query(`
    ALTER TABLE items
    ADD COLUMN IF NOT EXISTS standard_item_id INTEGER REFERENCES pantry_standard_items(id) ON DELETE RESTRICT
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shopping_lists (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shopping_list_items (
      id SERIAL PRIMARY KEY,
      shopping_list_id INTEGER NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      amount TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_checked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_zones_name_lower_unique ON zones (LOWER(name))
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pantry_standard_items_name_lower_unique
    ON pantry_standard_items (LOWER(name))
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_items_standard_item_id ON items(standard_item_id)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id ON shopping_list_items(shopping_list_id)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS budget_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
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
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    ALTER TABLE budget_categories
    ADD COLUMN IF NOT EXISTS budget_amount_rappen INTEGER NOT NULL DEFAULT 0
  `);

  await pool.query(`
    ALTER TABLE budget_categories
    ADD COLUMN IF NOT EXISTS budget_frequency TEXT NOT NULL DEFAULT 'monthly'
  `);

  await pool.query(`
    ALTER TABLE budget_category_plans
    ADD COLUMN IF NOT EXISTS budget_amount_rappen INTEGER NOT NULL DEFAULT 0
  `);

  await pool.query(`
    ALTER TABLE budget_category_plans
    ADD COLUMN IF NOT EXISTS budget_frequency TEXT NOT NULL DEFAULT 'monthly'
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS budget_periods (
      id SERIAL PRIMARY KEY,
      month_key TEXT NOT NULL,
      start_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS budget_accounts (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      initial_rappen INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    ALTER TABLE budget_items
    ADD COLUMN IF NOT EXISTS auto_book BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    ALTER TABLE budget_items
    ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT
  `);
  await pool.query(`
    ALTER TABLE budget_items
    ADD COLUMN IF NOT EXISTS account_entry_type TEXT
  `);

  await pool.query(`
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
  `);

  await pool.query(`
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
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    ALTER TABLE budget_transactions
    ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES budget_accounts(id) ON DELETE RESTRICT
  `);
  await pool.query(`
    ALTER TABLE budget_transactions
    ADD COLUMN IF NOT EXISTS account_entry_type TEXT
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS budget_goal_contributions (
      id SERIAL PRIMARY KEY,
      goal_id INTEGER NOT NULL REFERENCES budget_goals(id) ON DELETE CASCADE,
      transaction_id INTEGER REFERENCES budget_transactions(id) ON DELETE SET NULL,
      amount_rappen INTEGER NOT NULL,
      contributed_on TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS budget_creditor_payments (
      id SERIAL PRIMARY KEY,
      creditor_id INTEGER NOT NULL REFERENCES budget_creditors(id) ON DELETE CASCADE,
      transaction_id INTEGER REFERENCES budget_transactions(id) ON DELETE SET NULL,
      amount_rappen INTEGER NOT NULL,
      paid_on TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);

  await pool.query(`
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
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_category_plans_category_scenario
    ON budget_category_plans(category_id, scenario)
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_periods_month_key
    ON budget_periods(month_key)
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_transactions_occurrence_key
    ON budget_transactions(occurrence_key)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_budget_transactions_month
    ON budget_transactions(occurred_on)
  `);

  const zoneBackfillRows = await pool.query<{ storage_zone: string }>(`
    SELECT DISTINCT storage_zone
    FROM items
    WHERE storage_zone <> ''
  `);

  for (const row of zoneBackfillRows.rows) {
    const zoneName = String(row.storage_zone || "").trim();
    if (!zoneName) {
      continue;
    }

    await pool.query(
      `
        INSERT INTO zones (name, floor, room, details, created_at, updated_at)
        VALUES ($1, '', '', '', $2, $3)
        ON CONFLICT DO NOTHING
      `,
      [zoneName, now, now]
    );
  }
}

export async function withTransaction<T>(
  callback: (connection: DatabaseConnection) => Promise<T>
): Promise<T> {
  await ensureDatabase();
  const connection = await getDatabasePool().connect();

  try {
    await connection.query("BEGIN");
    const result = await callback(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

export async function queryDatabase<T extends DatabaseRow = DatabaseRow>(
  text: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  await ensureDatabase();
  return getDatabasePool().query<T>(text, params);
}
