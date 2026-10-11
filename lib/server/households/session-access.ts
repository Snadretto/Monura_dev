import { randomUUID } from "node:crypto";

import { ensureCoreDatabase, getDatabasePool, withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { configuredSubjectIdentity } from "@/lib/server/core/admin-contract";
import { AuthenticationError, HouseholdUnavailableError } from "@/lib/server/errors";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { resolveHouseholdModuleManifest } from "@/lib/server/households/module-policy";
import type { HouseholdSummary } from "@/lib/types";

export type IdentityAccess = { identityId: string; isInstanceAdmin: boolean; households: HouseholdSummary[] };

async function readAccess(database: DatabaseExecutor, identity: SubjectIdentity): Promise<IdentityAccess | null> {
  const rows = (await database.query<{
    identity_id: string; is_instance_admin: boolean; household_id: string | null; name: string | null;
  }>(`SELECT i.id AS identity_id, i.is_instance_admin, h.id AS household_id, h.name
      FROM monura_identities i
      LEFT JOIN monura_household_memberships m ON m.identity_id = i.id AND m.is_active
      LEFT JOIN monura_households h ON h.id = m.household_id AND h.is_active
      WHERE i.issuer = $1 AND i.subject = $2 AND i.is_active
      ORDER BY h.name, h.id`, [identity.issuer, identity.subject])).rows;
  if (!rows[0]) return null;
  return {
    identityId: rows[0].identity_id, isInstanceAdmin: rows[0].is_instance_admin,
    households: rows.flatMap(row => row.household_id ? [{ id: row.household_id, name: row.name! }] : [])
  };
}

// Only call after OIDC verification. This creates no grants, household or admin.
export async function registerAuthenticatedIdentity(input: SubjectIdentity): Promise<IdentityAccess> {
  const identity = configuredSubjectIdentity(input);
  return withCoreAdministrationTransaction(async database => {
    await database.query(
      `INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $2, $3)
       ON CONFLICT (issuer, subject) DO NOTHING`, [randomUUID(), identity.issuer, identity.subject]
    );
    const access = await readAccess(database, identity);
    if (!access) throw new AuthenticationError("Authentication required.");
    return access;
  });
}

export async function getIdentityAccess(input: SubjectIdentity): Promise<IdentityAccess | null> {
  const identity = configuredSubjectIdentity(input);
  await ensureCoreDatabase();
  return readAccess(getDatabasePool(), identity);
}

// Core metadata projection only. Domain operations must reauthorize under the
// share locks of withHouseholdTransaction; this read is not a domain capability.
export async function getAuthorizedHouseholdManifest(input: SubjectIdentity, householdId: string) {
  const identity = configuredSubjectIdentity(input);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(householdId)) throw new HouseholdUnavailableError();
  await ensureCoreDatabase();
  const rows = (await getDatabasePool().query<{ module_id: string | null }>(
    `SELECT hm.module_id FROM monura_identities i
     JOIN monura_household_memberships m ON m.identity_id = i.id AND m.is_active
     JOIN monura_households h ON h.id = m.household_id AND h.is_active
     LEFT JOIN monura_household_modules hm ON hm.household_id = h.id AND hm.is_enabled
     WHERE i.issuer = $1 AND i.subject = $2 AND i.is_active AND h.id = $3`,
    [identity.issuer, identity.subject, householdId]
  )).rows;
  if (!rows.length) throw new HouseholdUnavailableError();
  return resolveHouseholdModuleManifest(rows.flatMap(row => row.module_id ? [row.module_id] : []));
}
