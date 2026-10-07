import { randomUUID } from "node:crypto";
import { withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { HouseholdUnavailableError, ValidationError } from "@/lib/server/errors";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { getInstalledModuleIds, validateHouseholdModuleSelection } from "@/lib/server/households/module-policy";
import { assertAdminHouseholdRevision, readAdminHousehold } from "@/lib/server/core/household-record";
import { resolveDirectoryUser, searchDirectoryUsers } from "@/lib/server/core/keycloak-directory";
import {
  recordAdministrationAudit, requireAuditReason, requireBoolean, requireCoreId,
  requireInstanceAdmin, type CoreIdentityRow
} from "@/lib/server/core/admin-contract";

async function findIdentity(database: DatabaseExecutor, id: string): Promise<CoreIdentityRow> {
  const result = await database.query<CoreIdentityRow>(
    "SELECT id, issuer, subject, is_active, is_instance_admin FROM monura_identities WHERE id = $1 FOR SHARE", [id]
  );
  if (!result.rows[0]) throw new ValidationError("Identity not found.");
  return result.rows[0];
}

async function requireHousehold(database: DatabaseExecutor, id: string): Promise<boolean> {
  const result = await database.query<{ is_active: boolean }>(
    "SELECT is_active FROM monura_households WHERE id = $1 FOR SHARE", [id]
  );
  if (!result.rows[0]) throw new HouseholdUnavailableError();
  return result.rows[0].is_active;
}

// All functions require a SERVER-authenticated actor; routes/CSRF live in #57/#58.
// Even self-enrolment is an explicit, authorized, audited mutation, not a read side effect.
type MembershipChange = { householdId: string; identityId: string; active: boolean; reason: string; revision?: unknown };

async function changeMembership(database: DatabaseExecutor, administrator: CoreIdentityRow, input: MembershipChange) {
    const householdId = requireCoreId(input.householdId), identityId = requireCoreId(input.identityId);
    const active = requireBoolean(input.active), reason = requireAuditReason(input.reason);
    if (input.revision !== undefined) await assertAdminHouseholdRevision(database, householdId, input.revision);
    const householdActive = await requireHousehold(database, householdId);
    const target = await findIdentity(database, identityId);
    if (active && target.issuer !== administrator.issuer) {
      throw new ValidationError("Grant membership only to an identity from the configured issuer.");
    }
    if (active && (!householdActive || !target.is_active)) {
      throw new ValidationError("Reactivate the household and identity explicitly before granting membership.");
    }
    const previous = await database.query<{ is_active: boolean }>(
      "SELECT is_active FROM monura_household_memberships WHERE household_id = $1 AND identity_id = $2",
      [householdId, identityId]
    );
    const before = previous.rows[0]?.is_active ?? false;
    if (before === active) return { changed: false };
    await database.query(
      `INSERT INTO monura_household_memberships (household_id, identity_id, is_active) VALUES ($1, $2, $3)
       ON CONFLICT (household_id, identity_id) DO UPDATE SET is_active = EXCLUDED.is_active`,
      [householdId, identityId, active]
    );
    await recordAdministrationAudit(database, administrator.id, householdId,
      active ? "household.membership.granted" : "household.membership.revoked",
      { identityId, before, after: active, selfAssignment: administrator.id === identityId, reason });
    return { changed: true };
}

export async function setHouseholdMembership(actor: SubjectIdentity, input: MembershipChange): Promise<{ changed: boolean }> {
  return withCoreAdministrationTransaction(async database => {
    return changeMembership(database, await requireInstanceAdmin(database, actor), input);
  });
}

// Network I/O is outside the Core lock; reauthorize afterwards. Only exact
// provider-resolved IDs are imported, never a browser-supplied issuer or profile.
export async function searchAssignableUsers(actor: SubjectIdentity, search: unknown, first: number) {
  await withCoreAdministrationTransaction(database => requireInstanceAdmin(database, actor));
  const users = await searchDirectoryUsers(search, first);
  await withCoreAdministrationTransaction(database => requireInstanceAdmin(database, actor));
  return users;
}

export async function assignDirectoryMembership(actor: SubjectIdentity, input: {
  householdId: string; subject: unknown; revision: unknown; reason: unknown;
}) {
  await withCoreAdministrationTransaction(async database => {
    await requireInstanceAdmin(database, actor);
    await assertAdminHouseholdRevision(database, requireCoreId(input.householdId), input.revision);
    requireAuditReason(input.reason);
  });
  const user = await resolveDirectoryUser(input.subject);
  return withCoreAdministrationTransaction(async database => {
    const admin = await requireInstanceAdmin(database, actor);
    const householdId = requireCoreId(input.householdId), reason = requireAuditReason(input.reason);
    await assertAdminHouseholdRevision(database, householdId, input.revision);
    if (!await requireHousehold(database, householdId)) throw new ValidationError("Reactivate the household before granting membership.");
    await database.query(`INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $2, $3)
      ON CONFLICT (issuer, subject) DO NOTHING`, [randomUUID(), admin.issuer, user.subject]);
    const identity = (await database.query<{ id: string }>(
      "SELECT id FROM monura_identities WHERE issuer = $1 AND subject = $2", [admin.issuer, user.subject]
    )).rows[0];
    return changeMembership(database, admin, { householdId, identityId: identity.id, active: true, reason });
  });
}

export async function setHouseholdActive(actor: SubjectIdentity, input: {
  householdId: string; active: unknown; revision: unknown; reason: unknown;
}): Promise<{ changed: boolean }> {
  return withCoreAdministrationTransaction(async database => {
    const administrator = await requireInstanceAdmin(database, actor);
    const householdId = requireCoreId(input.householdId), active = requireBoolean(input.active);
    const reason = requireAuditReason(input.reason);
    await assertAdminHouseholdRevision(database, householdId, input.revision);
    const before = await readAdminHousehold(database, householdId);
    if (before.active === active) return { changed: false };
    // Preserve memberships, assignments and domain data. The update waits for
    // admitted household transactions; subsequent access rechecks this flag.
    await database.query("UPDATE monura_households SET is_active = $1 WHERE id = $2", [active, householdId]);
    await recordAdministrationAudit(database, administrator.id, householdId,
      "household.activation.changed", { before: before.active, after: active, reason });
    return { changed: true };
  });
}

export async function setHouseholdModules(
  actor: SubjectIdentity,
  input: { householdId: string; moduleIds: unknown; reason: string; revision?: unknown }
): Promise<{ changed: boolean }> {
  return withCoreAdministrationTransaction(async database => {
    const administrator = await requireInstanceAdmin(database, actor);
    const householdId = requireCoreId(input.householdId), reason = requireAuditReason(input.reason);
    const selected = validateHouseholdModuleSelection(input.moduleIds, getInstalledModuleIds());
    if (input.revision !== undefined) await assertAdminHouseholdRevision(database, householdId, input.revision);
    await requireHousehold(database, householdId);
    const assignments = await database.query<{ module_id: string; is_enabled: boolean }>(
      "SELECT module_id, is_enabled FROM monura_household_modules WHERE household_id = $1 ORDER BY module_id", [householdId]
    );
    const before = assignments.rows.filter(row => row.is_enabled).map(row => row.module_id).sort();
    if (JSON.stringify(before) === JSON.stringify([...selected].sort())) return { changed: false };
    // Change only assignment flags: no module data, install/global configuration or other households.
    for (const row of assignments.rows.filter(row => row.is_enabled && !selected.includes(row.module_id as typeof selected[number]))) {
      await database.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1 AND module_id = $2", [householdId, row.module_id]);
    }
    for (const moduleId of selected) {
      if (assignments.rows.some(row => row.module_id === moduleId && row.is_enabled)) continue;
      await database.query(
        `INSERT INTO monura_household_modules (household_id, module_id, is_enabled) VALUES ($1, $2, TRUE)
         ON CONFLICT (household_id, module_id) DO UPDATE SET is_enabled = TRUE`, [householdId, moduleId]
      );
    }
    await recordAdministrationAudit(database, administrator.id, householdId,
      "household.modules.changed", { before, after: selected, reason });
    return { changed: true };
  });
}

async function changeIdentityFlag(
  actor: SubjectIdentity, identityIdInput: string, enabledInput: boolean, reasonInput: string,
  flag: "is_active" | "is_instance_admin"
): Promise<{ changed: boolean }> {
  return withCoreAdministrationTransaction(async database => {
    const administrator = await requireInstanceAdmin(database, actor);
    const identityId = requireCoreId(identityIdInput), enabled = requireBoolean(enabledInput);
    const reason = requireAuditReason(reasonInput), target = await findIdentity(database, identityId);
    if (enabled && target.issuer !== administrator.issuer) {
      throw new ValidationError("Grant or reactivate only an identity from the configured issuer.");
    }
    if (target[flag] === enabled) return { changed: false };
    if (flag === "is_instance_admin" && enabled && !target.is_active) {
      throw new ValidationError("Reactivate the identity explicitly before granting administration.");
    }
    if (!enabled && target.is_active && target.is_instance_admin && target.issuer === administrator.issuer) {
      const remaining = await database.query<{ id: string }>(
        "SELECT id FROM monura_identities WHERE is_active AND is_instance_admin AND id <> $1 AND issuer = $2",
        [identityId, administrator.issuer]
      );
      if (remaining.rows.length === 0) throw new ValidationError("The last active instance administrator cannot be removed or deactivated.");
    }
    // flag is a closed, internal union, never request-provided SQL.
    await database.query(`UPDATE monura_identities SET ${flag} = $1 WHERE id = $2`, [enabled, identityId]);
    await recordAdministrationAudit(database, administrator.id, null,
      flag === "is_instance_admin" ? "identity.administration.changed" : "identity.activation.changed",
      { identityId, before: target[flag], after: enabled, reason });
    return { changed: true };
  });
}

export function setInstanceAdmin(actor: SubjectIdentity, identityId: string, enabled: boolean, reason: string) {
  return changeIdentityFlag(actor, identityId, enabled, reason, "is_instance_admin");
}

export function setIdentityActive(actor: SubjectIdentity, identityId: string, active: boolean, reason: string) {
  return changeIdentityFlag(actor, identityId, active, reason, "is_active");
}
