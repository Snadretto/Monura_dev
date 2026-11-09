import type { DatabaseExecutor } from "./db";

// Versioned end contracts retain historical safety checks at the new owner.
export type OwnedSchemaSnapshot = Awaited<ReturnType<typeof captureOwnedSchema>>;
export async function captureOwnedSchema(database: DatabaseExecutor, tables: readonly string[]) {
  const schema = String((await database.query("SELECT current_schema() AS schema")).rows[0].schema);
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") return value.replaceAll(`\"${schema}\".`, "").replaceAll(`${schema}.`, "");
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    return value;
  };
  const queries = {
    tables: `SELECT relname AS name,relkind AS kind,relrowsecurity AS enabled,relforcerowsecurity AS forced
      FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname=ANY($1::text[]) ORDER BY relname`,
    columns: `SELECT c.relname AS table_name,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      a.attnotnull AS required,pg_get_expr(d.adbin,d.adrelid) AS default_value,a.attidentity AS identity,a.attgenerated AS generated,
      a.attcollation::regcollation::text AS collation FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped
      ORDER BY c.relname,a.attname`,
    constraints: `SELECT c.relname AS table_name,k.conname AS name,k.contype AS type,k.convalidated AS valid,
      pg_get_constraintdef(k.oid) AS definition,(k.confrelid=0 OR p.relnamespace=c.relnamespace) AS same_schema
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid LEFT JOIN pg_class p ON p.oid=k.confrelid
      WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[]) ORDER BY c.relname,k.conname`,
    indexes: `SELECT c.relname AS table_name,s.relname AS name,i.indisvalid AS valid,i.indisready AS ready,
      pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
      JOIN pg_class s ON s.oid=i.indexrelid WHERE c.relnamespace=current_schema()::regnamespace
      AND c.relname=ANY($1::text[]) ORDER BY c.relname,s.relname`,
    policies: `SELECT c.relname AS table_name,p.polname AS name,p.polpermissive AS permissive,p.polcmd AS command,
      p.polroles=ARRAY[0::oid] AS public_policy,ARRAY(SELECT rolname FROM pg_roles WHERE oid=ANY(p.polroles) ORDER BY rolname) AS roles,
      pg_get_expr(p.polqual,p.polrelid) AS read,pg_get_expr(p.polwithcheck,p.polrelid) AS write
      FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace=current_schema()::regnamespace
      AND c.relname=ANY($1::text[]) ORDER BY c.relname,p.polname`,
    triggers: `SELECT c.relname AS table_name,t.tgname AS name,t.tgenabled AS enabled,pg_get_triggerdef(t.oid) AS definition,
      p.prosrc AS body,p.prosecdef AS definer,p.proconfig AS configuration,l.lanname AS language,
      p.pronamespace=c.relnamespace AS same_schema FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_language l ON l.oid=p.prolang
      WHERE NOT t.tgisinternal AND c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])
      ORDER BY c.relname,t.tgname`
  };
  const result: Record<string, unknown> = {};
  for (const [key, sql] of Object.entries(queries)) result[key] = clean((await database.query(sql, [tables])).rows);
  return result;
}

export async function verifyOwnedSchema(database: DatabaseExecutor, tables: readonly string[], expected: OwnedSchemaSnapshot, label: string) {
  const actual = await captureOwnedSchema(database, tables);
  for (const key of Object.keys(expected)) if (JSON.stringify(actual[key]) !== JSON.stringify(expected[key])) {
    throw new Error(`Schema drift detected for ${label}: ${key} differ from the owning end contract.`);
  }
}
