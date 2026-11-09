// Operator provisioning is explicit; request handlers only verify/use the role.
import type { ModuleId } from "@/lib/modules";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { getModuleOwnedTablesForDatabase } from "@/lib/server/module-data";
import { withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { assertHouseholdDatabaseBoundary, quoteDatabaseIdentifier as quote } from "./rls";

export function householdDatabaseRole(): string {
  const role = process.env.MONURA_HOUSEHOLD_DB_ROLE?.trim();
  if (!role || !/^[a-z][a-z0-9_]{0,62}$/.test(role) || role.startsWith("pg_")) {
    throw new Error("Configure an explicit MONURA_HOUSEHOLD_DB_ROLE (lowercase PostgreSQL identifier).");
  }
  return role;
}

async function verify(database: DatabaseExecutor, role: string, schema: string, modules: ModuleId[]) {
  // Resolve the ledger while still the operator. Restricted domain roles must
  // never gain SELECT on the Core migration ledger just to verify their boundary.
  const required = new Map<ModuleId, readonly string[]>();
  for (const moduleId of modules) required.set(moduleId, await getModuleOwnedTablesForDatabase(database, moduleId));
  await database.query(`SET LOCAL ROLE ${quote(role)}`);
  try {
    for (const moduleId of modules) await assertHouseholdDatabaseBoundary(database, role, schema, moduleId, required.get(moduleId));
  } catch (error) {
    // A catalog/permission failure may already have aborted the transaction.
    // The outer rollback resets LOCAL ROLE; preserve the actionable failure.
    try { await database.query("RESET ROLE"); } catch { /* preserve original error */ }
    throw error;
  }
  await database.query("RESET ROLE");
}

export async function verifyHouseholdDatabaseRole(modules = getEnabledModuleIds()): Promise<void> {
  const role = householdDatabaseRole();
  await withCoreAdministrationTransaction(async database => {
    const location = (await database.query<{ schema: string }>("SELECT current_schema() AS schema")).rows[0];
    await verify(database, role, location.schema, modules);
  });
}

export async function provisionHouseholdDatabaseRole(modules = getEnabledModuleIds()): Promise<void> {
  await withCoreAdministrationTransaction(database => provisionHouseholdDatabaseRoleInTransaction(database, modules));
}

// Trusted operator transaction only; allows ownership DDL, grants, audit and both
// ledgers to commit atomically without opening a nested privileged transaction.
export async function provisionHouseholdDatabaseRoleInTransaction(database: DatabaseExecutor, modules: ModuleId[]): Promise<void> {
  const role = householdDatabaseRole();
  // Roles are cluster-wide. Serialize creation even when test/install schemas differ.
  await database.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`monura:household-role:${role}`]);
  const location = (await database.query<{ schema: string; owner: string }>(
    "SELECT current_schema() AS schema, current_user AS owner"
  )).rows[0];
  const existing = (await database.query<{ unsafe: boolean }>(
    `SELECT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolcanlogin
      OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)) AS unsafe
     FROM pg_roles WHERE rolname = $1`, [role]
  )).rows[0];
  if (role === location.owner || existing?.unsafe) throw new Error("Refusing an unsafe or inherited household database role.");
  if (!existing) await database.query(`CREATE ROLE ${quote(role)} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`);
  // Never grant the owner role TO the restricted role.
  await database.query(`GRANT ${quote(role)} TO ${quote(location.owner)}`);
  await database.query(`GRANT USAGE ON SCHEMA ${quote(location.schema)} TO ${quote(role)}`);
  for (const moduleId of modules) {
    const tables = await getModuleOwnedTablesForDatabase(database, moduleId);
    if (!tables.length) continue; // Registered modules behind the rollout gate have no schema yet.
    await database.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${tables.map(t => `${quote(location.schema)}.${quote(t)}`).join(", ")} TO ${quote(role)}`);
    const sequences = await database.query<{ name: string }>(
      `SELECT DISTINCT s.relname AS name FROM pg_class s JOIN pg_namespace n ON n.oid = s.relnamespace
       JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass
       JOIN pg_class t ON t.oid = d.refobjid
       WHERE s.relkind = 'S' AND n.nspname = $1 AND t.relnamespace = n.oid
         AND t.relname = ANY($2::text[]) AND d.deptype IN ('a', 'i')`, [location.schema, tables]
    );
    if (sequences.rows.length) await database.query(`GRANT USAGE ON SEQUENCE ${sequences.rows.map(s => `${quote(location.schema)}.${quote(s.name)}`).join(", ")} TO ${quote(role)}`);
  }
  // Bad policies, Core/PUBLIC grants, ownership or schema CREATE abort all grants.
  await verify(database, role, location.schema, modules);
}
