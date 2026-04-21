import { Pool, type PoolClient, type QueryResultRow } from "pg";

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

function createPool(): DatabasePool {
  return new Pool(
    DB_DSN
      ? {
          connectionString: DB_DSN
        }
      : {
          host: DB_HOST,
          port: DB_PORT,
          database: DB_NAME,
          user: DB_USER,
          password: DB_PASSWORD,
          connectionTimeoutMillis: DB_CONNECT_TIMEOUT * 1000,
          ssl:
            DB_SSLMODE && DB_SSLMODE !== "disable"
              ? {
                  rejectUnauthorized: false
                }
              : undefined
        }
  );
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
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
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
    CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id ON shopping_list_items(shopping_list_id)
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
