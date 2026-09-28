import { randomUUID } from "node:crypto";

import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import type { DatabaseExecutor } from "@/lib/server/db";
import { AuthorizationError, ValidationError } from "@/lib/server/errors";
import { subjectIdentityFromValidatedClaims, type SubjectIdentity } from "@/lib/server/households/identity";

export type CoreIdentityRow = {
  id: string; issuer: string; subject: string; is_active: boolean; is_instance_admin: boolean;
};

export function configuredSubjectIdentity(identity: SubjectIdentity): SubjectIdentity {
  return subjectIdentityFromValidatedClaims(
    { iss: identity?.issuer, sub: identity?.subject }, `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`
  );
}

export function requireCoreId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ValidationError("A valid identity or household ID is required.");
  }
  return value.toLowerCase();
}

export function requireAuditReason(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 400 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ValidationError("An audit reason of 1–400 characters without control characters is required.");
  }
  return value.trim();
}

export function requireBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new ValidationError("An explicit boolean is required.");
  return value;
}

// Caller already authenticated the subject on the server. No browser-supplied
// role flag, name, email or selected household can authorize this operation.
// Call inside the same locked Core transaction as the administrative mutation.
export async function requireInstanceAdmin(
  database: DatabaseExecutor, identity: SubjectIdentity
): Promise<CoreIdentityRow> {
  let subject: SubjectIdentity;
  try { subject = configuredSubjectIdentity(identity); }
  catch { throw new AuthorizationError(); }
  const result = await database.query<CoreIdentityRow>(
    `SELECT id, issuer, subject, is_active, is_instance_admin FROM monura_identities
     WHERE issuer = $1 AND subject = $2 AND is_active AND is_instance_admin FOR SHARE`,
    [subject.issuer, subject.subject]
  );
  if (!result.rows[0]) throw new AuthorizationError();
  return result.rows[0];
}

export async function recordAdministrationAudit(
  database: DatabaseExecutor,
  actorIdentityId: string | null,
  householdId: string | null,
  action: string,
  details: Record<string, unknown>
): Promise<void> {
  await database.query(
    `INSERT INTO monura_household_audit (id, actor_identity_id, household_id, action, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [randomUUID(), actorIdentityId, householdId, action, JSON.stringify(details)]
  );
}
