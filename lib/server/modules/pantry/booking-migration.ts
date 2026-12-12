import { defineSqlMigration } from "@/lib/server/module-migration";
import { defineSchemaTable, withSchemaVerification } from "@/lib/server/migration-schema";
import { householdPolicyStatements } from "@/lib/server/households/policy-sql";
import { verifyHouseholdTables } from "@/lib/server/households/migration-v1";
import { PANTRY_REFERENCE_MIGRATION } from "./reference-migration";
export const PANTRY_BOOKING_TABLES = ["pantry_stock_booking_events", "pantry_stock_bookings"] as const;
const body = "BEGIN RAISE EXCEPTION 'Stock booking history is append-only' USING ERRCODE='23514'; END";
const statements = [
  `CREATE TABLE pantry_stock_bookings (
    household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    id UUID NOT NULL, source_kind TEXT NOT NULL CHECK (source_kind IN ('purchase','cooking')),
    source_key TEXT NOT NULL CHECK (length(source_key) BETWEEN 1 AND 240),
    source_snapshot JSONB NOT NULL CHECK (jsonb_typeof(source_snapshot)='object'),
    created_at TEXT NOT NULL, PRIMARY KEY (household_id,id))`,
  "CREATE UNIQUE INDEX idx_pantry_stock_booking_source ON pantry_stock_bookings(household_id,source_kind,source_key)",
  `CREATE TABLE pantry_stock_booking_events (
    household_id UUID NOT NULL REFERENCES monura_households(id) ON DELETE RESTRICT,
    id UUID NOT NULL, booking_id UUID NOT NULL, revision INTEGER NOT NULL CHECK (revision>0),
    action TEXT NOT NULL CHECK (action IN ('post','correct','reverse')),
    request_hash TEXT NOT NULL CHECK (length(request_hash)=64),
    receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt)='object'), created_at TEXT NOT NULL,
    PRIMARY KEY (household_id,id),
    FOREIGN KEY (household_id,booking_id) REFERENCES pantry_stock_bookings(household_id,id) ON DELETE RESTRICT)`,
  "CREATE UNIQUE INDEX idx_pantry_stock_booking_revision ON pantry_stock_booking_events(household_id,booking_id,revision)",
  ...PANTRY_BOOKING_TABLES.flatMap(table => householdPolicyStatements("pantry", table)),
  `CREATE OR REPLACE FUNCTION monura_pantry_booking_immutable() RETURNS trigger LANGUAGE plpgsql AS $$${body}$$`,
  ...PANTRY_BOOKING_TABLES.map(table => `CREATE TRIGGER monura_pantry_booking_immutable BEFORE UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION monura_pantry_booking_immutable()`)
];
export const PANTRY_BOOKING_MIGRATION = withSchemaVerification({
  ...defineSqlMigration({ version: 5, name: "add-confirmed-stock-booking-history", checksum: "672c56f66e9250eca427368edf313770af03fa983429fe75b337e63fdcaa3907", statements }),
  async verify(database, options) {
    if (!options.schemaValidation)
      return;
    // New tables must not weaken the earlier catalog/stock security contracts.
    await PANTRY_REFERENCE_MIGRATION.verify?.(database, options);
    await verifyHouseholdTables(database, "pantry", [...PANTRY_BOOKING_TABLES], [{
      table: "pantry_stock_booking_events", columns: ["household_id", "booking_id"], parent: "pantry_stock_bookings", parentColumns: ["household_id", "id"], deleteRule: "r"
    }]);
    const triggers = (await database.query<{
      table_name: string;
      definition: string;
      enabled: string;
      body: string;
      security_definer: boolean;
      language: string;
      same_schema: boolean;
    }>(`SELECT c.relname AS table_name,replace(pg_get_triggerdef(t.oid),quote_ident(current_schema())||'.','') AS definition,
       t.tgenabled AS enabled,p.prosrc AS body,p.prosecdef AS security_definer,l.lanname AS language,p.pronamespace=c.relnamespace AS same_schema
       FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_language l ON l.oid=p.prolang
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[]) AND t.tgname='monura_pantry_booking_immutable'`, [[...PANTRY_BOOKING_TABLES]])).rows;
    if (triggers.length !== 2 || triggers.some(t => !t.same_schema || t.security_definer || t.language !== "plpgsql" || !["O", "A"].includes(t.enabled) || t.body !== body ||
      t.definition !== `CREATE TRIGGER monura_pantry_booking_immutable BEFORE DELETE OR UPDATE ON ${t.table_name} FOR EACH ROW EXECUTE FUNCTION monura_pantry_booking_immutable()`))
      throw new Error("Schema drift detected for pantry@5: unsafe booking history trigger.");
    const constraints = (await database.query<{
      table_name: string;
      definition: string;
    }>(`SELECT c.relname AS table_name,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.contype='c' AND c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [[...PANTRY_BOOKING_TABLES]])).rows;
    const actual = constraints.map(row => `${row.table_name}:${row.definition.replace(/::text|[\s()]/g, "")}`).sort();
    const expected = ["pantry_stock_bookings:CHECKsource_kind=ANYARRAY['purchase','cooking']", "pantry_stock_bookings:CHECKlengthsource_key>=1ANDlengthsource_key<=240", "pantry_stock_bookings:CHECKjsonb_typeofsource_snapshot='object'", "pantry_stock_booking_events:CHECKrevision>0", "pantry_stock_booking_events:CHECKaction=ANYARRAY['post','correct','reverse']", "pantry_stock_booking_events:CHECKlengthrequest_hash=64", "pantry_stock_booking_events:CHECKjsonb_typeofreceipt='object'"].sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error("Schema drift detected for pantry@5: booking checks differ.");
    const indexes = (await database.query<{
      name: string;
      definition: string;
      safe: boolean;
    }>(`SELECT c.relname AS name,replace(pg_get_indexdef(c.oid),quote_ident(current_schema())||'.','') AS definition,
       i.indisvalid AND i.indisready AND i.indimmediate AND i.indisunique AND i.indpred IS NULL AND i.indexprs IS NULL AS safe
       FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
       WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1::text[])`, [["idx_pantry_stock_booking_source", "idx_pantry_stock_booking_revision"]])).rows;
    const definitions: Record<string, string> = {
      idx_pantry_stock_booking_source: "CREATE UNIQUE INDEX idx_pantry_stock_booking_source ON pantry_stock_bookings USING btree (household_id, source_kind, source_key)",
      idx_pantry_stock_booking_revision: "CREATE UNIQUE INDEX idx_pantry_stock_booking_revision ON pantry_stock_booking_events USING btree (household_id, booking_id, revision)"
    };
    if (indexes.length !== 2 || indexes.some(i => !i.safe || i.definition !== definitions[i.name]))
      throw new Error("Schema drift detected for pantry@5: invalid booking uniqueness index or predicate.");
  }
}, "pantry@5", {
  tables: [
    defineSchemaTable("pantry_stock_bookings", { household_id: "uuid", id: "uuid", source_kind: "text", source_key: "text", source_snapshot: "jsonb", created_at: "text" }, { primaryKey: ["household_id", "id"] }),
    defineSchemaTable("pantry_stock_booking_events", { household_id: "uuid", id: "uuid", booking_id: "uuid", revision: "integer", action: "text", request_hash: "text", receipt: "jsonb", created_at: "text" }, { primaryKey: ["household_id", "id"] })
  ],
  indexes: [
    { name: "idx_pantry_stock_booking_source", table: "pantry_stock_bookings", unique: true, definitionIncludes: ["household_id", "source_kind", "source_key"] },
    { name: "idx_pantry_stock_booking_revision", table: "pantry_stock_booking_events", unique: true, definitionIncludes: ["household_id", "booking_id", "revision"] }
  ]
});
