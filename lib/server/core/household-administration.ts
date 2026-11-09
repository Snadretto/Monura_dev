import { randomUUID } from "node:crypto";
import type { AdminHouseholdList } from "@/lib/administration-types";
import { withCoreAdministrationTransaction } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/errors";
import { requireAuditReason, requireCoreId, requireInstanceAdmin, recordAdministrationAudit } from "@/lib/server/core/admin-contract";
import { assertAdminHouseholdRevision, readAdminHousehold } from "@/lib/server/core/household-record";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { getInstalledModuleIds, validateHouseholdModuleSelection } from "@/lib/server/households/module-policy";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { directoryConfigured } from "@/lib/server/core/keycloak-directory";
import { userCreationConfigured } from "@/lib/server/core/user-provisioning";
import { MODULE_CATALOG, isModuleRuntimeReady } from "@/lib/modules";

export function administrationOffset(value: unknown = 0): number {
  if ((typeof value !== "number" && typeof value !== "string") || !/^\d{1,6}$/.test(String(value))) {
    throw new ValidationError("Invalid page offset.");
  }
  return Number(value);
}

function householdName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ValidationError("Enter a household name of 1–100 characters without control characters.");
  }
  return value.trim();
}

export function listHouseholdAdministration(actor: SubjectIdentity, offset: unknown = 0): Promise<AdminHouseholdList> {
  return withCoreAdministrationTransaction(async database => {
    await requireInstanceAdmin(database, actor);
    const first = administrationOffset(offset);
    const rows = (await database.query<{ id: string; name: string; is_active: boolean }>(
      "SELECT id, name, is_active FROM monura_households ORDER BY name, id LIMIT 51 OFFSET $1", [first]
    )).rows;
    const enabled = getEnabledModuleIds();
    return {
      households: rows.slice(0, 50).map(row => ({ id: row.id, name: row.name, active: row.is_active })),
      modules: getInstalledModuleIds().map(id => ({ id, label: MODULE_CATALOG.find(module => module.id === id)!.label,
        globallyEnabled: enabled.includes(id), runtimeReady: isModuleRuntimeReady(id) })),
      next: rows.length > 50 ? first + 50 : null, directoryConfigured: directoryConfigured(), userCreationConfigured: userCreationConfigured()
    };
  });
}

export function getHouseholdAdministration(actor: SubjectIdentity, id: string) {
  return withCoreAdministrationTransaction(async database => {
    const admin = await requireInstanceAdmin(database, actor);
    return readAdminHousehold(database, requireCoreId(id), admin.id);
  });
}

export function createHousehold(actor: SubjectIdentity, input: { name: unknown; moduleIds: unknown; reason: unknown }) {
  return withCoreAdministrationTransaction(async database => {
    const admin = await requireInstanceAdmin(database, actor);
    const name = householdName(input.name), reason = requireAuditReason(input.reason);
    // Re-read inventory at save time. [] is explicitly allowed; no default modules or membership.
    const moduleIds = validateHouseholdModuleSelection(input.moduleIds, getInstalledModuleIds());
    const id = randomUUID();
    await database.query("INSERT INTO monura_households (id, name) VALUES ($1, $2)", [id, name]);
    for (const moduleId of moduleIds) await database.query(
      "INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, $2)", [id, moduleId]
    );
    await recordAdministrationAudit(database, admin.id, id, "household.created", { moduleIds, reason });
    return readAdminHousehold(database, id, admin.id);
  });
}

export function renameHousehold(actor: SubjectIdentity, id: string, input: { name: unknown; revision: unknown; reason: unknown }) {
  return withCoreAdministrationTransaction(async database => {
    const admin = await requireInstanceAdmin(database, actor);
    const householdId = requireCoreId(id), name = householdName(input.name), reason = requireAuditReason(input.reason);
    await assertAdminHouseholdRevision(database, householdId, input.revision);
    const before = await readAdminHousehold(database, householdId);
    if (before.name !== name) {
      await database.query("UPDATE monura_households SET name = $1 WHERE id = $2", [name, householdId]);
      // Names need not be duplicated into the audit history.
      await recordAdministrationAudit(database, admin.id, householdId, "household.renamed", { reason });
    }
    return readAdminHousehold(database, householdId, admin.id);
  });
}
