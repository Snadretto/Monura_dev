import { randomUUID } from "node:crypto";
import { coreMemoryDatabase } from "./core-memory-database";
import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import type { DatabasePool } from "@/lib/server/db";

// Synthetic in-memory fixtures only. Never use an application's configured DB.
export async function householdAuthFixture(memberships = 1) {
  const adapter = coreMemoryDatabase().adapters.createPg();
  const pool = new adapter.Pool() as DatabasePool;
  const database = await import("@/lib/server/db");
  database.setDatabasePoolForTesting(pool);
  await database.ensureCoreDatabase();
  const identity = { issuer: `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`, subject: "synthetic-household-member" };
  const identityId = randomUUID(), a = randomUUID(), b = randomUUID(), foreign = randomUUID();
  await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $2, $3)", [identityId, identity.issuer, identity.subject]);
  await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Synthetic A'), ($2, 'Synthetic B'), ($3, 'Private C')", [a, b, foreign]);
  for (const id of [a, b].slice(0, memberships)) {
    await pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $2)", [id, identityId]);
  }
  for (const moduleId of ["pantry", "planning", "budget", "vehicles"]) {
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, $2)", [a, moduleId]);
  }
  await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning')", [b]);
  const user = { username: "synthetic-user", displayName: "Synthetic User", email: "synthetic@example.invalid" };
  const tokens = { access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600, refresh_expires_in: 7200 };
  const sessionIds: string[] = [];
  return {
    pool, identity, identityId, a, b, foreign, user, tokens,
    async login(overrides = {}) {
      const auth = await import("@/lib/server/auth");
      const id = await auth.createSession({ ...tokens, ...overrides }, user, identity, "synthetic-nonce");
      sessionIds.push(id);
      return id;
    },
    async close() {
      const auth = await import("@/lib/server/auth");
      for (const id of sessionIds) auth.removeSession(id);
      (await import("@/lib/server/db")).setDatabasePoolForTesting(null);
      await pool.end?.();
    }
  };
}
