import type { DatabaseExecutor, DatabaseRow, MigrationVerificationOptions } from "@/lib/server/db";
import { CORE_MIGRATIONS } from "@/lib/server/core/migrations";
import { CORE_LEDGER_SCHEMA } from "@/lib/server/core/schema-contracts";
import { assertMigrationSchema } from "@/lib/server/migration-schema";
import { migrationPayloadChecksum } from "@/lib/server/module-migration";

type AppliedMigration = DatabaseRow & { version: number; name: string; checksum: string };

// Caller must hold the Core transaction advisory lock on this same connection.
// The entire bootstrap, verification and ledger update commit/roll back together.
export async function applyCoreMigrations(
  database: DatabaseExecutor,
  options: MigrationVerificationOptions
): Promise<void> {
  const names = new Set<string>();
  for (const [index, migration] of CORE_MIGRATIONS.entries()) {
    if (migration.version !== index + 1 || !migration.name || names.has(migration.name)) {
      throw new Error("Core migrations must be contiguous from version 1 with unique names.");
    }
    if (!/^[a-f0-9]{64}$/.test(migration.checksum) || migrationPayloadChecksum(migration.payload) !== migration.checksum) {
      throw new Error(`Migration core@${migration.version} checksum does not match its canonical payload.`);
    }
    names.add(migration.name);
  }

  await database.query(`CREATE TABLE IF NOT EXISTS monura_core_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await assertMigrationSchema(database, "core-ledger", CORE_LEDGER_SCHEMA, options);
  const applied = await database.query<AppliedMigration>(
    "SELECT version, name, checksum FROM monura_core_migrations ORDER BY version"
  );
  for (const [index, row] of applied.rows.entries()) {
    const migration = CORE_MIGRATIONS[index];
    if (!migration || Number(row.version) !== index + 1) {
      throw new Error(`Core database migration history contains unknown version ${row.version}.`);
    }
    if (row.name !== migration.name || String(row.checksum).trim() !== migration.checksum) {
      throw new Error(`Database migration core@${row.version} differs from the immutable application migration.`);
    }
    await migration.verify?.(database, options);
  }
  for (const migration of CORE_MIGRATIONS.slice(applied.rows.length)) {
    await migration.up(database);
    await migration.verify?.(database, options);
    await database.query(
      "INSERT INTO monura_core_migrations (version, name, checksum) VALUES ($1, $2, $3)",
      [migration.version, migration.name, migration.checksum]
    );
  }
}
