import { newDb } from "pg-mem";
import type { DatabaseConnection, DatabasePool, DatabaseRow } from "@/lib/server/db";

// pg-mem cannot implement PostgreSQL RLS or table locks. Skip only that syntax in
// these schema/ledger unit fixtures. Isolation and locking run against real PG.
export function memoryMigrationPool(): DatabasePool {
  const adapter = newDb().adapters.createPg();
  const pool = new adapter.Pool() as DatabasePool;
  const wrapped = new WeakSet<object>();
  function wrap<T extends DatabasePool | DatabaseConnection>(executor: T): T {
    if (wrapped.has(executor)) return executor;
    wrapped.add(executor);
    const query = executor.query.bind(executor);
    executor.query = async <Row extends DatabaseRow = DatabaseRow>(sql: string, params?: readonly unknown[]) => {
      if (/^(?:LOCK TABLE |CREATE POLICY |ALTER TABLE .* (?:ENABLE|FORCE) ROW LEVEL SECURITY)/i.test(sql.trim())) return { rows: [], rowCount: 0 };
      // pg-mem chooses different automatic FK names; give historical inline FKs
      // PostgreSQL's names so the new migration drops the same old constraint.
      sql = sql.replace("REFERENCES pantry_standard_items(id) ON DELETE RESTRICT", "CONSTRAINT items_standard_item_id_fkey REFERENCES pantry_standard_items(id) ON DELETE RESTRICT")
        .replace("REFERENCES shopping_lists(id) ON DELETE CASCADE", "CONSTRAINT shopping_list_items_shopping_list_id_fkey REFERENCES shopping_lists(id) ON DELETE CASCADE");
      const ownerTable = sql.match(/(?:CREATE TABLE IF NOT EXISTS|ALTER TABLE) ((?:budget_|vehicle)\w+)/i)?.[1];
      if (ownerTable && !sql.includes("ADD CONSTRAINT")) {
        sql = sql.replace(/(\w+) (INTEGER(?: NOT NULL| PRIMARY KEY| UNIQUE)*) REFERENCES ((?:budget_|vehicle)\w*)\(id\)/g,
          (_, column, type, parent) => `${column} ${type} CONSTRAINT ${ownerTable}_${column}_fkey REFERENCES ${parent}(id)`);
      }
      // Column-selective SET NULL is PostgreSQL syntax unsupported by pg-mem.
      sql = sql.replace(/ON DELETE SET NULL \(\w+\)/g, "ON DELETE SET NULL");
      if (sql.includes("SELECT DISTINCT ON (household_id, vehicle_id)")) {
        // pg-mem cannot parse this v11 backfill. These fresh-schema fixtures
        // contain no mileage; populated upgrades are verified on PostgreSQL.
        const existing = await query("SELECT id FROM vehicle_mileage_entries LIMIT 1");
        if (existing.rows.length) throw new Error("Mileage backfill fixtures require real PostgreSQL.");
        return { rows: [], rowCount: 0 };
      }
      return query<Row>(sql, params);
    };
    return executor;
  }
  const connect = pool.connect.bind(pool);
  pool.connect = async () => wrap(await connect());
  return wrap(pool);
}
