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
      return query<Row>(sql, params);
    };
    return executor;
  }
  const connect = pool.connect.bind(pool);
  pool.connect = async () => wrap(await connect());
  return wrap(pool);
}
