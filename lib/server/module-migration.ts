import { createHash } from "node:crypto";

import type { ModuleMigration } from "@/lib/server/db";

type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

function serializeCanonicalValue(value: CanonicalValue): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Migration payload numbers must be finite.");
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => serializeCanonicalValue(entry)).join(",")}]`;
  }

  const record = value as { readonly [key: string]: CanonicalValue };
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${serializeCanonicalValue(record[key]!)}`)
    .join(",")}}`;
}

export function canonicalMigrationPayload(value: CanonicalValue): string {
  return serializeCanonicalValue(value);
}

export function migrationPayloadChecksum(payload: string): string {
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export function defineSqlMigration(definition: {
  version: number;
  name: string;
  checksum: string;
  statements: readonly string[];
}): ModuleMigration {
  const statements = [...definition.statements];

  return {
    version: definition.version,
    name: definition.name,
    checksum: definition.checksum,
    payload: canonicalMigrationPayload({
      format: "monura/sql-migration/v1",
      statements
    }),
    async up(database) {
      for (const statement of statements) {
        await database.query(statement);
      }
    }
  };
}
