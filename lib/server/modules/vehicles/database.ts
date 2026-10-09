import type { DatabaseExecutor, DatabaseQueryResult, DatabaseRow } from "@/lib/server/db";
import { queryHouseholdDatabase, type HouseholdContext } from "@/lib/server/households/context";

export function vehiclesDatabase(context: HouseholdContext): DatabaseExecutor {
  return { query: (sql, params) => queryHouseholdDatabase(context, "vehicles", sql, params) };
}
export function queryVehiclesDatabase<T extends DatabaseRow = DatabaseRow>(context: HouseholdContext,
  sql: string, params: readonly unknown[] = []): Promise<DatabaseQueryResult<T>> {
  return queryHouseholdDatabase<T>(context, "vehicles", sql, params);
}
export function withVehiclesTransaction<T>(context: HouseholdContext,
  work: (database: DatabaseExecutor) => Promise<T>): Promise<T> {
  // Reuse the already-admitted outer transaction; never open a nested one.
  return work(vehiclesDatabase(context));
}
export async function lockVehiclesHousehold(context: HouseholdContext): Promise<void> {
  await queryVehiclesDatabase(context, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `monura:vehicles-household:${context?.householdId}`
  ]);
}

// One admitted PostgreSQL connection; no concurrent SQL on that connection.
export async function mapVehiclesSequentially<T, U>(rows: readonly T[], work: (row: T) => Promise<U>): Promise<U[]> {
  const result: U[] = [];
  for (const row of rows) result.push(await work(row));
  return result;
}
