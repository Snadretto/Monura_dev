import { MODULE_IDS, isKnownModuleId, type ModuleId } from "@/lib/modules";
import type { DatabaseExecutor } from "@/lib/server/db";
import { getModuleOwnedTables } from "@/lib/server/module-data";

// These helpers are for trusted migration SQL, never request-provided identifiers.
export function quoteDatabaseIdentifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error("Invalid household database identifier.");
  }
  return `"${value}"`;
}

function boundaryExpression(moduleId: ModuleId): string {
  if (!isKnownModuleId(moduleId)) throw new Error("Unknown household module.");
  return `household_id = NULLIF(current_setting('monura.household_id', true), '')::uuid
    AND current_setting('monura.module_id', true) = '${moduleId}'`;
}

// Append these statements to a NEW module migration after adding household_id,
// household-scoped unique keys and composite domain foreign keys. Not a runtime DDL path.
export function householdRowSecurityStatements(moduleId: ModuleId, table: string): string[] {
  if (!isKnownModuleId(moduleId) || !getModuleOwnedTables(moduleId).includes(table)) {
    throw new Error("Household policy must target a table owned by its module.");
  }
  const target = quoteDatabaseIdentifier(table);
  const expression = boundaryExpression(moduleId);
  return [
    `ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${target} FORCE ROW LEVEL SECURITY`,
    `CREATE POLICY monura_household_access ON ${target} FOR ALL TO PUBLIC USING (true) WITH CHECK (true)`,
    `CREATE POLICY monura_household_boundary ON ${target} AS RESTRICTIVE FOR ALL TO PUBLIC
       USING (${expression}) WITH CHECK (${expression})`
  ];
}

function normalizedExpression(value: string | null): string {
  return (value ?? "").replace(/::text|[\s()]/g, "");
}

type SecuredTable = {
  oid: string;
  name: string;
  kind: string;
  enabled: boolean;
  forced: boolean;
  owner_access: boolean;
  data_access: boolean;
  unsafe_access: boolean;
  household_column: boolean;
  command: string | null;
  permissive: boolean | null;
  public_policy: boolean | null;
  read_expression: string | null;
  write_expression: string | null;
};

// Fail closed before exposing the connection to domain code. Never cache this:
// operational grants/policies may have changed since the previous request.
export async function assertHouseholdDatabaseBoundary(
  database: DatabaseExecutor,
  role: string,
  schema: string,
  moduleId: ModuleId
): Promise<void> {
  const roles = await database.query<{
    role: string; unsafe: boolean; schema_create: boolean; schema_usage: boolean;
  }>(
    `SELECT current_user AS role,
       (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolcanlogin) AS unsafe,
       has_schema_privilege(current_user, $1, 'CREATE') AS schema_create,
       has_schema_privilege(current_user, $1, 'USAGE') AS schema_usage
     FROM pg_roles WHERE rolname = current_user`, [schema]
  );
  const current = roles.rows[0];
  if (!current || current.role !== role || current.unsafe || current.schema_create || !current.schema_usage) {
    throw new Error("Household data access requires a restricted NOLOGIN database role.");
  }
  const inventory = new Map(MODULE_IDS.flatMap(owner =>
    getModuleOwnedTables(owner).map(table => [table, owner] as const)
  ));
  const tables = await database.query<SecuredTable>(
    `SELECT c.oid::text AS oid, c.relname AS name, c.relkind AS kind,
       c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
       pg_has_role(current_user, c.relowner, 'USAGE') AS owner_access,
       (has_table_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,DELETE')
         OR has_any_column_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE')) AS data_access,
       (has_table_privilege(current_user, c.oid, 'TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(current_user, c.oid, 'REFERENCES')) AS unsafe_access,
       EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
         AND a.attname = 'household_id' AND a.atttypid = 'uuid'::regtype
         AND a.attnotnull AND NOT a.attisdropped) AS household_column,
       p.polcmd AS command, p.polpermissive AS permissive,
       p.polroles = ARRAY[0::oid] AS public_policy,
       pg_get_expr(p.polqual, p.polrelid) AS read_expression,
       pg_get_expr(p.polwithcheck, p.polrelid) AS write_expression
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'monura_household_boundary'
     WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`, [schema]
  );
  const required = new Set(getModuleOwnedTables(moduleId));
  const protectedTables: string[] = [];
  for (const table of tables.rows) {
    const owner = inventory.get(table.name);
    // No Core/admin/legacy/view access through the role handed to module code.
    if (!table.data_access && !table.unsafe_access && !table.owner_access && !required.has(table.name)) continue;
    const expected = owner ? normalizedExpression(boundaryExpression(owner)) : null;
    if (!owner || table.kind !== "r" || table.owner_access || table.unsafe_access ||
        !table.enabled || !table.forced || !table.household_column ||
        table.command !== "*" || table.permissive !== false || table.public_policy !== true ||
        normalizedExpression(table.read_expression) !== expected ||
        normalizedExpression(table.write_expression) !== expected) {
      throw new Error(`Household database boundary is missing or unsafe for ${table.name}.`);
    }
    required.delete(table.name);
    protectedTables.push(table.oid);
  }
  if (required.size > 0) throw new Error("Module has not completed its household schema migration.");

  const foreignKeys = await database.query<{
    table_name: string; parent: string; parent_schema: string; validated: boolean;
    columns: string[]; parent_columns: string[];
  }>(
    `SELECT child.relname AS table_name, parent.relname AS parent, n.nspname AS parent_schema,
       k.convalidated AS validated,
       ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num, position)
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.num ORDER BY x.position) AS columns,
       ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num, position)
         JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = x.num ORDER BY x.position) AS parent_columns
     FROM pg_constraint k JOIN pg_class child ON child.oid = k.conrelid
     JOIN pg_class parent ON parent.oid = k.confrelid
     JOIN pg_namespace n ON n.oid = parent.relnamespace
     WHERE k.contype = 'f' AND k.conrelid = ANY($1::oid[])`, [protectedTables]
  );
  for (const table of tables.rows.filter(table => protectedTables.includes(table.oid))) {
    const links = foreignKeys.rows.filter(link => link.table_name === table.name);
    if (!links.some(link => link.parent_schema === schema && link.parent === "monura_households" &&
        link.columns.join() === "household_id" && link.parent_columns.join() === "id")) {
      throw new Error(`Missing Core household ownership reference for ${table.name}.`);
    }
    for (const link of links) {
      const position = link.columns.indexOf("household_id");
      const coreOwner = link.parent === "monura_households" &&
        link.columns.join() === "household_id" && link.parent_columns.join() === "id";
      if (!link.validated || link.parent_schema !== schema || (!coreOwner && (
        inventory.get(link.parent) !== inventory.get(table.name) ||
        position < 0 || link.parent_columns[position] !== "household_id"
      ))) {
        throw new Error(`Unsafe cross-household or cross-module reference on ${table.name}.`);
      }
    }
  }
}
