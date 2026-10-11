import { createHash } from "node:crypto";
import type { AdminHousehold } from "@/lib/administration-types";
import type { DatabaseExecutor } from "@/lib/server/db";
import { AdministrationConflictError, HouseholdUnavailableError } from "@/lib/server/errors";

// Administration metadata only, called under the shared Core administration lock.
// Audit count prevents an A -> B -> A edit from making an old form valid again.
export async function readAdminHousehold(database: DatabaseExecutor, id: string, actorId = ""): Promise<AdminHousehold> {
  const row = (await database.query<{ id: string; name: string; is_active: boolean }>(
    "SELECT id, name, is_active FROM monura_households WHERE id = $1 FOR SHARE", [id]
  )).rows[0];
  if (!row) throw new HouseholdUnavailableError();
  const modules = (await database.query<{ module_id: string }>(
    "SELECT module_id FROM monura_household_modules WHERE household_id = $1 AND is_enabled ORDER BY module_id", [id]
  )).rows.map(item => item.module_id);
  const members = (await database.query<{ id: string; subject: string; issuer: string; is_active: boolean }>(
    `SELECT i.id, i.subject, i.issuer, i.is_active FROM monura_household_memberships m
     JOIN monura_identities i ON i.id = m.identity_id WHERE m.household_id = $1 AND m.is_active ORDER BY i.id`, [id]
  )).rows;
  const auditCount = (await database.query<{ count: string }>(
    "SELECT COUNT(*) AS count FROM monura_household_audit WHERE household_id = $1", [id]
  )).rows[0].count;
  return {
    id: row.id, name: row.name, active: row.is_active, moduleIds: modules,
    members: members.map(member => ({ identityId: member.id, subject: member.subject, issuer: member.issuer,
      identityActive: member.is_active, self: member.id === actorId })),
    revision: createHash("sha256").update(JSON.stringify([row, modules, members, String(auditCount)])).digest("hex")
  };
}

export async function assertAdminHouseholdRevision(database: DatabaseExecutor, id: string, revision: unknown): Promise<void> {
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision) ||
      (await readAdminHousehold(database, id)).revision !== revision) throw new AdministrationConflictError();
}
