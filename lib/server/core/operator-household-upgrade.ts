// Operator-only first-household confirmation. No realm enumeration or session inference.
import { createHash, randomUUID } from "node:crypto";
import { MODULE_IDS } from "@/lib/modules";
import { withCoreAdministrationTransaction, type DatabaseExecutor } from "@/lib/server/db";
import { getEnabledModuleIds } from "@/lib/server/module-config";
import { getModuleOwnedTables } from "@/lib/server/module-data";
import { inspectModuleFiles } from "@/lib/server/module-files";
import { quoteDatabaseIdentifier as quote } from "@/lib/server/households/rls";
import { configuredSubjectIdentity, requireCoreId, requireAuditReason, recordAdministrationAudit } from "./admin-contract";

export type HouseholdUpgradeRequest = {
  householdId: string; householdName: string; issuer: string; adminSubject: string;
  memberSubjects: string[]; reason: string;
};

export function normalizeHouseholdUpgradeRequest(input: HouseholdUpgradeRequest): HouseholdUpgradeRequest {
  if (!input || Object.keys(input).sort().join() !== "adminSubject,householdId,householdName,issuer,memberSubjects,reason" ||
      typeof input.householdName !== "string" || !input.householdName.trim() || input.householdName.trim().length > 100 ||
      /[\u0000-\u001f\u007f]/.test(input.householdName) || !Array.isArray(input.memberSubjects) || input.memberSubjects.length > 1000) {
    throw new Error("Supply only the explicit first-household, administrator, member subjects and audit reason.");
  }
  const admin = configuredSubjectIdentity({ issuer: input.issuer, subject: input.adminSubject });
  const members = input.memberSubjects.map(subject => configuredSubjectIdentity({ issuer: input.issuer, subject }).subject).sort();
  if (new Set(members).size !== members.length) throw new Error("Duplicate member subjects are not allowed.");
  return { householdId: requireCoreId(input.householdId), householdName: input.householdName.trim(),
    issuer: admin.issuer, adminSubject: admin.subject, memberSubjects: members, reason: requireAuditReason(input.reason) };
}

async function buildPlan(database: DatabaseExecutor, request: HouseholdUpgradeRequest) {
  const location = (await database.query("SELECT current_database() AS database, current_schema() AS schema")).rows[0];
  const anchor = (await database.query<{ household_id: string }>("SELECT household_id FROM monura_legacy_household WHERE singleton_id = 1 FOR UPDATE")).rows[0];
  const setup = (await database.query<{ details: { request: HouseholdUpgradeRequest; initialModuleIds: string[] } }>(
    "SELECT details FROM monura_household_audit WHERE action = 'operator.household-upgrade.confirmed' ORDER BY created_at LIMIT 1"
  )).rows[0];
  if (anchor || setup) {
    // JSONB key order is not stable. Compare canonical requests.
    if (!anchor || !setup || anchor.household_id !== request.householdId ||
        JSON.stringify(normalizeHouseholdUpgradeRequest(setup.details.request)) !== JSON.stringify(request)) {
      throw new Error("The confirmed legacy owner or original setup differs. Never substitute another household; use normal administration afterwards.");
    }
  } else if ((await database.query("SELECT id FROM monura_households LIMIT 1")).rows.length) {
    throw new Error("First-household upgrade requires an empty household registry. Existing households require reviewed operator recovery.");
  }
  const identities = (await database.query(
    "SELECT id, issuer, subject, is_active, is_instance_admin FROM monura_identities ORDER BY issuer, subject"
  )).rows;
  const subjects = new Set([request.adminSubject, ...request.memberSubjects]);
  if (!setup && identities.some(i => i.issuer === request.issuer && subjects.has(i.subject as string) && !i.is_active)) {
    throw new Error("An explicitly selected identity is inactive; recover it separately before first-household confirmation.");
  }
  const inventory = [];
  for (const moduleId of MODULE_IDS) {
    const tables = [];
    for (const table of getModuleOwnedTables(moduleId)) {
      const exists = (await database.query("SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename = $1", [table])).rows.length > 0;
      const rowCount = exists ? Number((await database.query<{ count: string }>(`SELECT COUNT(*) AS count FROM ${quote(table)}`)).rows[0].count) : 0;
      tables.push({ name: table, exists, rowCount });
    }
    inventory.push({ moduleId, tables, files: await inspectModuleFiles(moduleId) });
  }
  const plan = { version: 1, location, request, confirmed: Boolean(setup),
    initialModuleIds: setup?.details.initialModuleIds ?? getEnabledModuleIds(),
    globallyEnabledModuleIds: getEnabledModuleIds(), inventory, identities,
    auditEventCount: Number((await database.query<{ count: string }>("SELECT COUNT(*) AS count FROM monura_household_audit")).rows[0].count) };
  return { ...plan, planHash: createHash("sha256").update(JSON.stringify(plan)).digest("hex") };
}

export async function planHouseholdUpgrade(input: HouseholdUpgradeRequest) {
  const request = normalizeHouseholdUpgradeRequest(input);
  return withCoreAdministrationTransaction(database => buildPlan(database, request));
}

export async function applyHouseholdUpgrade(input: HouseholdUpgradeRequest, expectedPlanHash: string) {
  const request = normalizeHouseholdUpgradeRequest(input);
  if (!/^[a-f0-9]{64}$/.test(expectedPlanHash)) throw new Error("An exact plan hash is required.");
  return withCoreAdministrationTransaction(async database => {
    const plan = await buildPlan(database, request);
    if (plan.planHash !== expectedPlanHash) throw new Error("The upgrade plan changed. Review a fresh plan.");
    if (plan.confirmed) return { confirmed: true, changed: false, householdId: request.householdId };
    await database.query("INSERT INTO monura_households (id, name) VALUES ($1, $2)", [request.householdId, request.householdName]);
    for (const subject of new Set([request.adminSubject, ...request.memberSubjects])) {
      const existing = plan.identities.find(i => i.issuer === request.issuer && i.subject === subject);
      const id = existing?.id ?? randomUUID();
      if (!existing) await database.query("INSERT INTO monura_identities (id, issuer, subject, is_instance_admin) VALUES ($1, $2, $3, $4)", [id, request.issuer, subject, subject === request.adminSubject]);
      else if (subject === request.adminSubject) await database.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [id]);
      if (request.memberSubjects.includes(subject)) await database.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $2)", [request.householdId, id]);
    }
    for (const moduleId of plan.initialModuleIds) await database.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, $2)", [request.householdId, moduleId]);
    await database.query("INSERT INTO monura_legacy_household (singleton_id, household_id) VALUES (1, $1)", [request.householdId]);
    await recordAdministrationAudit(database, null, request.householdId, "operator.household-upgrade.confirmed", {
      source: "operator-cli", request, initialModuleIds: plan.initialModuleIds,
      disabledLegacyOwner: request.householdId, planHash: plan.planHash
    });
    return { confirmed: true, changed: true, householdId: request.householdId };
  });
}
