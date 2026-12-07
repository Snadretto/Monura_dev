import { DataType } from "pg-mem";
import { coreMemoryDatabase } from "./core-memory-database";
import { randomUUID } from "node:crypto";
import type { DatabaseConnection, DatabasePool, DatabaseRow } from "@/lib/server/db";

// pg-mem cannot implement PostgreSQL RLS or table locks. Skip only that syntax in
// these schema/ledger unit fixtures. Isolation and locking run against real PG.
export function memoryMigrationPool(): DatabasePool {
  const memory = coreMemoryDatabase({});
  memory.public.registerFunction({ name: "gen_random_uuid", args: [], returns: DataType.uuid, impure: true, implementation: randomUUID });
  memory.public.registerFunction({ name:"jsonb_typeof",args:[DataType.jsonb],returns:DataType.text,implementation:(value:unknown)=>value===null?"null":Array.isArray(value)?"array":typeof value });
  memory.public.registerFunction({ name: "jsonb_typeof", args: [DataType.jsonb], returns: DataType.text,
    implementation: (value: unknown) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value });
  memory.public.registerFunction({ name: "btrim", args: [DataType.text], returns: DataType.text, implementation: (value: string) => value.trim() });
  memory.public.registerFunction({ name: "length", args: [DataType.text], returns: DataType.integer, implementation: (value: string) => value.length });
  const adapter = memory.adapters.createPg();
  const pool = new adapter.Pool() as DatabasePool;
  const wrapped = new WeakSet<object>();
  function wrap<T extends DatabasePool | DatabaseConnection>(executor: T): T {
    if (wrapped.has(executor)) return executor;
    wrapped.add(executor);
    const query = executor.query.bind(executor);
    executor.query = async <Row extends DatabaseRow = DatabaseRow>(sql: string, params?: readonly unknown[]) => {
      // Immutable-reference triggers are checked on real PostgreSQL; pg-mem has no PL/pgSQL.
      if (/^CREATE (?:OR REPLACE FUNCTION|TRIGGER) monura_pantry_reference_immutable/i.test(sql.trim())) return { rows: [], rowCount: 0 };
      if (/^CREATE (?:OR REPLACE FUNCTION|TRIGGER) monura_pantry_booking_immutable/i.test(sql.trim())) return { rows: [], rowCount: 0 };
      if (/^CREATE (?:OR REPLACE FUNCTION|TRIGGER) monura_planning_preview_immutable/i.test(sql.trim())) return { rows: [], rowCount: 0 };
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

      // pg-mem implements date subtraction as an interval instead of PG's integer
      // day count. Its schema/ledger fixtures omit only this check term; real PG
      // suites verify the inclusive 366-day CHECK and reject catalog drift.
      sql = sql.replace(" AND end_on - start_on <= 365", "");
      return query<Row>(sql, params);
    };
    return executor;
  }
  const connect = pool.connect.bind(pool);
  pool.connect = async () => wrap(await connect());
  return wrap(pool);
}
