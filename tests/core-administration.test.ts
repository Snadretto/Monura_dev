import { randomUUID } from "node:crypto";
import { DataType } from "pg-mem";
import { coreMemoryDatabase } from "./helpers/core-memory-database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { ensureCoreDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { AuthorizationError, ValidationError } from "@/lib/server/errors";
import { handleRouteError } from "@/lib/server/http";
import { setHouseholdMembership, setHouseholdModules, setIdentityActive, setInstanceAdmin } from "@/lib/server/core/administration";
import { applyOperatorAdmin, planOperatorAdmin, type OperatorAdminRequest } from "@/lib/server/core/operator-admin";
import { runHouseholdWork } from "@/lib/server/households/execution-scope";

const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
const actor = { issuer, subject: "synthetic-administrator" };
const member = { issuer, subject: "synthetic-member" };
const adminId = randomUUID(), memberId = randomUUID(), a = randomUUID(), b = randomUUID();

describe("Core administration and operator contract", () => {
  let pool: DatabasePool;

  beforeEach(async () => {
    const db = coreMemoryDatabase();
    db.public.registerFunction({ name: "current_database", returns: DataType.text, implementation: () => "monura_admin_tests" });
    const adapter = db.adapters.createPg();
    pool = new adapter.Pool() as DatabasePool;
    setDatabasePoolForTesting(pool);
    await ensureCoreDatabase();
  });

  afterEach(async () => { setDatabasePoolForTesting(null); await pool.end?.(); });

  async function fixture() {
    await pool.query("INSERT INTO monura_identities (id, issuer, subject, is_instance_admin) VALUES ($1, $3, $4, TRUE), ($2, $3, $5, FALSE)", [adminId, memberId, issuer, actor.subject, member.subject]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Synthetic A'), ($2, 'Synthetic B')", [a, b]);
  }
  function request(operation: "bootstrap" | "recover" = "bootstrap"): OperatorAdminRequest {
    return { operation, ...actor, reason: "Synthetic operator test" };
  }

  it("plans without granting rights, then bootstraps only the confirmed identity with an atomic audit", async () => {
    const input = request(), plan = await planOperatorAdmin(input);
    expect(plan.target).toBeNull();
    expect((await pool.query("SELECT * FROM monura_identities")).rows).toEqual([]);
    await expect(applyOperatorAdmin(input, "0".repeat(64))).rejects.toThrow("plan changed");
    const applied = await applyOperatorAdmin(input, plan.planHash);
    expect(applied.changed).toBe(true);
    expect((await pool.query("SELECT issuer, subject, is_instance_admin FROM monura_identities")).rows).toEqual([{ ...actor, is_instance_admin: true }]);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rows).toEqual([]);
    expect((await pool.query("SELECT * FROM monura_households")).rows).toEqual([]);
    const audit = (await pool.query("SELECT actor_identity_id, action, details FROM monura_household_audit")).rows[0];
    expect(audit.actor_identity_id).toBeNull();
    expect(audit.action).toBe("operator.admin.bootstrap");
    expect(audit.details).toMatchObject({ source: "operator-cli", identityId: applied.identityId });
    await expect(planOperatorAdmin(input)).rejects.toThrow("already exists");
  });

  it("requires an exact configured issuer/subject and explicit recovery for inactive identities", async () => {
    await fixture();
    await pool.query("UPDATE monura_identities SET is_active = FALSE WHERE id = $1", [adminId]);
    await expect(planOperatorAdmin(request("recover"))).rejects.toThrow("--reactivate");
    await expect(planOperatorAdmin({ ...request(), reactivate: true })).rejects.toThrow("only for recovery");
    await expect(planOperatorAdmin({ ...request("recover"), issuer: `${issuer}/other` })).rejects.toThrow("valid issuer");
    const input = { ...request("recover"), reactivate: true };
    const plan = await planOperatorAdmin(input);
    await applyOperatorAdmin(input, plan.planHash);
    expect((await pool.query("SELECT is_active, is_instance_admin FROM monura_identities WHERE id = $1", [adminId])).rows).toEqual([{ is_active: true, is_instance_admin: true }]);
    const noChange = await planOperatorAdmin(input);
    expect(await applyOperatorAdmin(input, noChange.planHash)).toEqual({ changed: false, identityId: adminId });
    expect((await pool.query("SELECT * FROM monura_household_audit")).rows).toHaveLength(1);
  });

  it("binds confirmation to subject, reason, reactivation and current state", async () => {
    const input = request(), plan = await planOperatorAdmin(input);
    for (const changed of [{ ...input, subject: member.subject }, { ...input, reason: "Changed reason" }, { ...input, operation: "recover" as const }]) {
      await expect(applyOperatorAdmin(changed, plan.planHash)).rejects.toThrow("plan changed");
    }
    await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $2, $3)", [adminId, issuer, actor.subject]);
    await expect(applyOperatorAdmin(input, plan.planHash)).rejects.toThrow("plan changed");
    expect((await pool.query("SELECT is_instance_admin FROM monura_identities")).rows).toEqual([{ is_instance_admin: false }]);
  });

  it("permits explicit audited self-enrolment but never role-based implicit membership", async () => {
    await fixture();
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rows).toEqual([]);
    const input = { householdId: a, identityId: adminId, active: true, reason: "Explicit self-enrolment" };
    expect(await setHouseholdMembership(actor, input)).toEqual({ changed: true });
    expect(await setHouseholdMembership(actor, input)).toEqual({ changed: false });
    await setHouseholdMembership(actor, { ...input, householdId: b });
    await setHouseholdMembership(actor, { ...input, active: false });
    expect((await pool.query("SELECT is_active FROM monura_household_memberships WHERE household_id = $1", [b])).rows).toEqual([{ is_active: true }]);
    const audit = (await pool.query("SELECT actor_identity_id, details FROM monura_household_audit")).rows;
    expect(audit).toHaveLength(3);
    expect(audit.every(row => row.actor_identity_id === adminId)).toBe(true);
    expect(audit[0].details).toMatchObject({ selfAssignment: true, identityId: adminId, before: false, after: true });
  });

  it("denies ordinary, forged and inactive admins before revealing target existence", async () => {
    await fixture();
    await expect(setHouseholdMembership(member, { householdId: a, identityId: memberId, active: true, reason: "Denied" })).rejects.toBeInstanceOf(AuthorizationError);
    await expect(setInstanceAdmin(member, memberId, true, "Self promotion denied")).rejects.toBeInstanceOf(AuthorizationError);
    await expect(setHouseholdMembership({ ...actor, subject: "missing", is_instance_admin: true } as typeof actor, { householdId: "invalid", identityId: memberId, active: true, reason: "Denied" })).rejects.toBeInstanceOf(AuthorizationError);
    await pool.query("UPDATE monura_identities SET is_active = FALSE WHERE id = $1", [adminId]);
    await expect(setHouseholdModules(actor, { householdId: a, moduleIds: ["planning"], reason: "Denied" })).rejects.toBeInstanceOf(AuthorizationError);
    expect((await pool.query("SELECT * FROM monura_household_audit")).rows).toEqual([]);
    const response = handleRouteError(new AuthorizationError());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden." });
  });

  it("preserves the last active administrator, and allows audited changes with another admin", async () => {
    await fixture();
    await expect(setInstanceAdmin(actor, adminId, false, "Last admin")).rejects.toThrow("last active");
    await expect(setIdentityActive(actor, adminId, false, "Last admin")).rejects.toThrow("last active");
    await setInstanceAdmin(actor, memberId, true, "Grant second admin");
    await setInstanceAdmin(actor, adminId, false, "Step down");
    await expect(setHouseholdModules(actor, { householdId: a, moduleIds: [], reason: "Old rights" })).rejects.toBeInstanceOf(AuthorizationError);
    await setIdentityActive(member, adminId, false, "Explicit deactivation");
    await expect(setInstanceAdmin(member, adminId, true, "Must not reactivate implicitly")).rejects.toThrow("Reactivate");
    await setIdentityActive(member, adminId, true, "Explicit reactivation");
  });

  it("persists independent module assignments, rejects unknown IDs and retains disabled rows", async () => {
    await fixture();
    await setHouseholdModules(actor, { householdId: a, moduleIds: ["pantry", "planning"], reason: "A modules" });
    await setHouseholdModules(actor, { householdId: b, moduleIds: ["budget"], reason: "B modules" });
    await expect(setHouseholdModules(actor, { householdId: a, moduleIds: ["unknown"], reason: "Denied" })).rejects.toBeInstanceOf(ValidationError);
    await setHouseholdModules(actor, { householdId: a, moduleIds: [], reason: "Temporarily disable A" });
    expect((await pool.query("SELECT module_id, is_enabled FROM monura_household_modules WHERE household_id = $1", [a])).rows).toHaveLength(2);
    expect((await pool.query("SELECT module_id, is_enabled FROM monura_household_modules WHERE household_id = $1", [b])).rows).toEqual([{ module_id: "budget", is_enabled: true }]);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rows).toEqual([]);
  });

  it("rejects missing reasons, implicit booleans and enrolment of inactive identities", async () => {
    await fixture();
    await expect(setInstanceAdmin(actor, memberId, "true" as unknown as boolean, "Invalid flag")).rejects.toThrow("boolean");
    await expect(setHouseholdModules(actor, { householdId: a, moduleIds: [], reason: " " })).rejects.toThrow("audit reason");
    await pool.query("UPDATE monura_identities SET is_active = FALSE WHERE id = $1", [memberId]);
    await expect(setHouseholdMembership(actor, { householdId: a, identityId: memberId, active: true, reason: "Not automatic" })).rejects.toThrow("Reactivate");
  });

  it("does not count old-issuer administrators as recovery coverage or grant them current access", async () => {
    await fixture();
    await pool.query("UPDATE monura_identities SET issuer = $1, is_instance_admin = TRUE WHERE id = $2", [`${issuer}-retired`, memberId]);
    await expect(setInstanceAdmin(actor, adminId, false, "Only current issuer admin")).rejects.toThrow("last active");
    await expect(setHouseholdMembership(actor, { householdId: a, identityId: memberId, active: true, reason: "Not the same issuer" })).rejects.toThrow("configured issuer");
    await expect(setInstanceAdmin(actor, memberId, true, "Not the same issuer")).rejects.toThrow("configured issuer");
    await setInstanceAdmin(actor, memberId, false, "Retire old issuer administration");
  });

  it("invalidates a recovery plan even if intervening grants return the target to the same state", async () => {
    await fixture();
    const input = { ...request("recover"), subject: member.subject };
    const plan = await planOperatorAdmin(input);
    await setInstanceAdmin(actor, memberId, true, "Temporary grant");
    await setInstanceAdmin(actor, memberId, false, "Grant revoked");
    await expect(applyOperatorAdmin(input, plan.planHash)).rejects.toThrow("plan changed");
  });

  it("cannot bootstrap or administer from a household domain callback", async () => {
    await runHouseholdWork(async () => {
      await expect(planOperatorAdmin(request())).rejects.toThrow("cannot open privileged");
      await expect(setInstanceAdmin(actor, adminId, true, "Denied")).rejects.toThrow("cannot open privileged");
    });
  });
});
