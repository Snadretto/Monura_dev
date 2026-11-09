import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { ensureCoreDatabase, ensureDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { withHouseholdTransaction, type HouseholdContext } from "@/lib/server/households/context";
import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { getModuleOwnedTablesForDatabase } from "@/lib/server/module-data";
import type { ModuleId } from "@/lib/modules";
import { seedLegacyPlanningSchema } from "./legacy-planning-schema";

// Actual PostgreSQL role/RLS; no mocked context or application database fallback.
export async function postgresPantryPlanningFixture(enabledModuleIds: ModuleId[] = ["pantry", "planning"]) {
  const url = process.env.MONURA_TEST_DATABASE_URL;
  if (!url) throw new Error("A disposable MONURA_TEST_DATABASE_URL is required.");
  const suffix = randomUUID().replaceAll("-", ""), schema = `monura_pantry_${suffix}`, role = `monura_pantry_role_${suffix}`;
  const admin = new Pool({ connectionString: url, ssl: false, max: 2 });
  const pool = new Pool({ connectionString: url, ssl: false, max: 8, application_name: schema, options: `-c search_path=${schema} -c jit=off` });
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const identities = Object.fromEntries(["a-only", "b-only", "both", "planning-only", "admin"].map(subject => [subject, randomUUID()]));
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  const savedRole = process.env.MONURA_HOUSEHOLD_DB_ROLE, savedModules = process.env.MONURA_ENABLED_MODULES;
  await admin.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`);
  async function reset() {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    process.env.MONURA_HOUSEHOLD_DB_ROLE = role; process.env.MONURA_ENABLED_MODULES = enabledModuleIds.join(",");
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    await ensureCoreDatabase();
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'A'), ($2, 'B'), ($3, 'Planning only')", [a, b, c]);
    for (const [subject, id] of Object.entries(identities)) await pool.query(
      "INSERT INTO monura_identities (id, issuer, subject, is_instance_admin) VALUES ($1, $2, $3, $4)", [id, issuer, subject, subject === "admin"]
    );
    for (const [subject, households] of [["a-only", [a]], ["b-only", [b]], ["both", [a, b]], ["planning-only", [c]]] as const) {
      for (const household of households) await pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $2)", [household, identities[subject]]);
    }
    for (const household of [a, b]) for (const moduleId of enabledModuleIds) await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, $2)", [household, moduleId]);
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [c]);
    if (enabledModuleIds.includes("planning")) await seedLegacyPlanningSchema(pool);
    await ensureDatabase(enabledModuleIds);
    await grant();
  }
  async function grant() {
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    const tables = (await Promise.all(enabledModuleIds.map(id => getModuleOwnedTablesForDatabase(pool as unknown as DatabasePool, id)))).flat();
    if (tables.length) await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${tables.join(", ")} TO ${role}`);
    const sequences = (await pool.query<{ name: string }>(
      `SELECT DISTINCT s.relname AS name FROM pg_class s JOIN pg_depend d ON d.objid=s.oid AND d.classid='pg_class'::regclass
       JOIN pg_class t ON t.oid=d.refobjid WHERE s.relkind='S' AND s.relnamespace=current_schema()::regnamespace
       AND t.relnamespace=s.relnamespace AND t.relname=ANY($1::text[]) AND d.deptype IN ('a','i')`, [tables]
    )).rows;
    if (sequences.length) await pool.query(`GRANT USAGE ON SEQUENCE ${sequences.map(row => row.name).join(", ")} TO ${role}`);
  }
  async function run<T>(householdId: string, moduleId: ModuleId, callback: (context: HouseholdContext) => Promise<T>, subject = "both") {
    const revision = `synthetic-${householdId}`;
    return withHouseholdTransaction({ identity: { issuer, subject }, householdId, revision }, moduleId, revision, callback);
  }
  async function close() {
    setDatabasePoolForTesting(null); await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.query(`DROP ROLE IF EXISTS ${role}`); await admin.end();
    if (savedRole === undefined) delete process.env.MONURA_HOUSEHOLD_DB_ROLE; else process.env.MONURA_HOUSEHOLD_DB_ROLE = savedRole;
    if (savedModules === undefined) delete process.env.MONURA_ENABLED_MODULES; else process.env.MONURA_ENABLED_MODULES = savedModules;
  }
  return { admin, pool, schema, role, a, b, c, identities, issuer, reset, grant, run, close };
}
