import type { DatabaseExecutor, ModuleMigration } from "@/lib/server/db";
import type { ModuleId } from "@/lib/modules";
import { canonicalMigrationPayload } from "@/lib/server/module-migration";
import { withSchemaVerification, type MigrationSchemaContract } from "@/lib/server/migration-schema";
import { householdBoundaryExpression, householdPolicyStatements, quoteDatabaseIdentifier } from "@/lib/server/households/policy-sql";

type CompositeReference = { table: string; columns: string[]; parent: string; parentColumns: string[]; deleteRule: string };
const normalize = (value: string) => value.replace(/::text|[\s()]/g, "");

// Frozen v1 backfill program. Future changes need a new version, not edited semantics.
export function defineHouseholdMigrationV1(definition: {
  moduleId: ModuleId; version: number; name: string; checksum: string;
  tables: readonly string[]; statements: readonly string[]; contract: MigrationSchemaContract;
  references: CompositeReference[];
  // Additive, explicitly declared references are allowed by historical verifiers;
  // the owning later migration requires them. Never part of the frozen payload.
  optionalReferences?: CompositeReference[];
}): ModuleMigration {
  const tables = [...definition.tables];
  const lock = `LOCK TABLE ${tables.map(quoteDatabaseIdentifier).join(", ")} IN ACCESS EXCLUSIVE MODE`;
  const anchor = "SELECT household_id FROM monura_legacy_household WHERE singleton_id = 1 FOR SHARE";
  const count = tables.map(table => `SELECT COUNT(*)::int AS total FROM ${quoteDatabaseIdentifier(table)}`);
  const statements = [...definition.statements, ...tables.flatMap(table => householdPolicyStatements(definition.moduleId, table))];
  const migration: ModuleMigration = {
    version: definition.version, name: definition.name, checksum: definition.checksum,
    payload: canonicalMigrationPayload({ format: "monura/household-migration/v1", moduleId: definition.moduleId,
      lock, anchor, count, backfill: "require-confirmed-anchor-for-existing-rows; preserve-ids; never-infer-from-session",
      statements }),
    async up(database) {
      await database.query(lock);
      const existing = [];
      for (const sql of count) existing.push(await database.query<{ total: number }>(sql));
      const owner = (await database.query<{ household_id: string }>(anchor)).rows[0]?.household_id ?? null;
      if (existing.some(result => Number(result.rows[0]?.total) > 0) && !owner) {
        throw new Error(`Confirm monura_legacy_household before migrating existing ${definition.moduleId} data.`);
      }
      for (const sql of statements) {
        await database.query(sql, sql.includes("SET household_id = $1") ? [owner] : []);
      }
    },
    async verify(database, options) {
      if (options.schemaValidation) await verifyHouseholdTables(database, definition.moduleId, tables, definition.references, definition.optionalReferences);
    }
  };
  return withSchemaVerification(migration, `${definition.moduleId}@${definition.version}`, definition.contract);
}

export async function verifyHouseholdTables(database: DatabaseExecutor, moduleId: ModuleId, tables: string[], references: CompositeReference[], optionalReferences: CompositeReference[] = []) {
  const policies = (await database.query<{ name: string; enabled: boolean; forced: boolean; permissive: boolean;
    command: string; public_policy: boolean; read: string; write: string }>(
    `SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
       p.polpermissive AS permissive, p.polcmd AS command, p.polroles = ARRAY[0::oid] AS public_policy,
       pg_get_expr(p.polqual, p.polrelid) AS read, pg_get_expr(p.polwithcheck, p.polrelid) AS write
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'monura_household_boundary'
     WHERE n.nspname = current_schema() AND c.relname = ANY($1::text[])`, [tables]
  )).rows;
  const expression = normalize(householdBoundaryExpression(moduleId));
  for (const table of tables) {
    const policy = policies.find(row => row.name === table);
    if (!policy?.enabled || !policy.forced || policy.permissive !== false || policy.command !== "*" ||
        !policy.public_policy || normalize(policy.read ?? "") !== expression || normalize(policy.write ?? "") !== expression) {
      throw new Error(`Schema drift detected for ${moduleId}: unsafe household policy on ${table}.`);
    }
  }
  const keys = (await database.query<{ table_name: string; parent: string; columns: string[]; parent_columns: string[];
    valid: boolean; same_schema: boolean; delete_rule: string }>(
    `SELECT child.relname AS table_name, parent.relname AS parent, k.convalidated AS valid,
       child.relnamespace = parent.relnamespace AS same_schema, k.confdeltype AS delete_rule,
       ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num, pos)
         JOIN pg_attribute a ON a.attrelid = child.oid AND a.attnum = x.num ORDER BY x.pos) AS columns,
       ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num, pos)
         JOIN pg_attribute a ON a.attrelid = parent.oid AND a.attnum = x.num ORDER BY x.pos) AS parent_columns
     FROM pg_constraint k JOIN pg_class child ON child.oid = k.conrelid
     JOIN pg_class parent ON parent.oid = k.confrelid JOIN pg_namespace n ON n.oid = child.relnamespace
     WHERE k.contype = 'f' AND n.nspname = current_schema() AND child.relname = ANY($1::text[])`, [tables]
  )).rows;
  for (const table of tables) {
    const actual = keys.filter(key => key.table_name === table);
    const additions = optionalReferences.filter(reference => reference.table === table && actual.some(key => key.parent === reference.parent));
    const expected = [{ table, columns: ["household_id"], parent: "monura_households", parentColumns: ["id"], deleteRule: "r" },
      ...references.filter(reference => reference.table === table), ...additions];
    if (actual.length !== expected.length || expected.some(reference => !actual.some(key => key.valid && key.same_schema &&
      key.parent === reference.parent && key.delete_rule === reference.deleteRule &&
      JSON.stringify(key.columns) === JSON.stringify(reference.columns) && JSON.stringify(key.parent_columns) === JSON.stringify(reference.parentColumns)))) {
      throw new Error(`Schema drift detected for ${moduleId}: unsafe household references on ${table}.`);
    }
  }
}
