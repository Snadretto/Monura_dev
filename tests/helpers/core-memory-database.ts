import { newDb } from "pg-mem";

// pg-mem invents *_constraint_1 for unnamed CHECKs; PostgreSQL uses
// <table>_<column>_check. Normalize that name only, retaining actual predicates.
// Real DDL/check validation and the immutable payload are exercised on PostgreSQL.
export function coreMemoryDatabase(options: Parameters<typeof newDb>[0] = { noAstCoverageCheck: true }) {
  const database = newDb(options);
  database.public.interceptQueries(sql => {
    const canonical = "module_id TEXT NOT NULL CHECK";
    if (/^\s*CREATE TABLE IF NOT EXISTS monura_household_modules\b/.test(sql) && sql.includes(canonical)) {
      database.public.none(sql.replace(canonical, "module_id TEXT NOT NULL CONSTRAINT monura_household_modules_module_id_check CHECK"));
      return [];
    }
    return null;
  });
  return database;
}
