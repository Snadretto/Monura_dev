import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { ensureCoreDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { assignDirectoryMembership, setHouseholdActive, setHouseholdMembership, setHouseholdModules, setIdentityActive, setInstanceAdmin } from "@/lib/server/core/administration";
import { createHousehold, getHouseholdAdministration, renameHousehold } from "@/lib/server/core/household-administration";
import { planOperatorAdmin, applyOperatorAdmin, type OperatorAdminRequest } from "@/lib/server/core/operator-admin";
import { createUser } from "@/lib/server/core/user-provisioning";

const postgresUrl = process.env.MONURA_TEST_DATABASE_URL;
const describeWithPostgres = postgresUrl ? describe.sequential : describe.skip;
const exec = promisify(execFile);

describeWithPostgres("PostgreSQL Core administrator safety", () => {
  const schema = `monura_admin_${randomUUID().replaceAll("-", "")}`;
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  const actor = { issuer, subject: "synthetic-admin-a" }, other = { issuer, subject: "synthetic-admin-b" };
  const a = randomUUID(), b = randomUUID(), household = randomUUID();
  let admin: Pool, pool: Pool, bundleDirectory: string;

  beforeAll(async () => {
    admin = new Pool({ connectionString: postgresUrl, ssl: false, max: 2 });
    pool = new Pool({ connectionString: postgresUrl, ssl: false, max: 6, options: `-c search_path=${schema}` });
    // An isolated generated bundle; resolves external pg through node_modules.
    bundleDirectory = await mkdtemp(path.join(process.cwd(), "node_modules", ".monura-admin-cli-"));
    await build({ entryPoints: ["scripts/instance-admin.ts"], outfile: path.join(bundleDirectory, "instance-admin.mjs"),
      bundle: true, format: "esm", platform: "node", target: "node24", packages: "external", logLevel: "silent" });
  });

  beforeEach(async () => {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    await ensureCoreDatabase();
  });

  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  afterAll(async () => {
    setDatabasePoolForTesting(null);
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
    if (bundleDirectory) await rm(bundleDirectory, { recursive: true, force: true });
  });

  async function fixture(twoAdmins = false) {
    await pool.query("INSERT INTO monura_identities (id, issuer, subject, is_instance_admin) VALUES ($1, $3, $4, TRUE), ($2, $3, $5, $6)", [a, b, issuer, actor.subject, other.subject, twoAdmins]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'Synthetic household')", [household]);
  }
  function request(subject = actor.subject, operation: "bootstrap" | "recover" = "bootstrap"): OperatorAdminRequest {
    return { operation, issuer, subject, reason: "Synthetic PostgreSQL operator test" };
  }
  async function failAudit() {
    await pool.query(`CREATE FUNCTION fail_admin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic audit failure'; END; $$`);
    await pool.query("CREATE TRIGGER reject_admin_audit BEFORE INSERT ON monura_household_audit FOR EACH ROW EXECUTE FUNCTION fail_admin_audit()");
  }

  function syntheticDirectory() {
    vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID", "synthetic-read-only");
    vi.stubEnv("MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET", "synthetic-not-real");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/token")
      ? { access_token: "synthetic-service-token" }
      : { id: "synthetic-pre-login", username: "synthetic", enabled: true })));
  }

  const account = { username: "synthetic-new-account", firstName: "Synthetic", lastName: "User", email: "synthetic-new@example.invalid", temporaryPassword: "synthetic-temporary-password", reason: "Approved synthetic account creation" };
  function syntheticAccountService() {
    vi.stubEnv("MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID", "synthetic-account-client");
    vi.stubEnv("MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET", "synthetic-account-secret");
    const provider = vi.fn(async (url: string) => url.endsWith("/token") ? Response.json({ access_token: "synthetic-token" })
      : new Response(null, { status: 201, headers: { Location: url + "/synthetic-created-account" } }));
    vi.stubGlobal("fetch", provider);
    return provider;
  }

  it("commits intent before external account creation and never creates Monura grants", async () => {
    await fixture(); const provider = syntheticAccountService();
    provider.mockImplementationOnce(async () => Response.json({ access_token: "synthetic-token" }));
    provider.mockImplementationOnce(async (url: string) => {
      expect((await pool.query("SELECT * FROM monura_household_audit WHERE action='identity.creation.requested'")).rowCount).toBe(1);
      return new Response(null, { status: 201, headers: { Location: url + "/synthetic-created-account" } });
    });
    expect((await createUser(actor, account)).subject).toBe("synthetic-created-account");
    expect((await pool.query("SELECT * FROM monura_household_audit WHERE action='identity.creation.finished' AND details->>'outcome'='created'")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_identities WHERE subject='synthetic-created-account'")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
    expect(JSON.stringify((await pool.query("SELECT details FROM monura_household_audit")).rows)).not.toContain(account.temporaryPassword);
  });

  it("refuses the external write if its intent cannot be audited", async () => {
    await fixture(); const provider = syntheticAccountService(); await failAudit();
    await expect(createUser(actor, account)).rejects.toThrow("synthetic audit failure");
    expect(provider).toHaveBeenCalledTimes(1); // Token request only.
    expect((await pool.query("SELECT * FROM monura_household_audit")).rowCount).toBe(0);
  });

  it("retains committed intent and reports uncertainty if completion auditing fails", async () => {
    await fixture(); const provider = syntheticAccountService();
    await pool.query(`CREATE FUNCTION fail_creation_result() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='identity.creation.finished' THEN RAISE EXCEPTION 'synthetic result failure'; END IF; RETURN NEW; END; $$`);
    await pool.query("CREATE TRIGGER reject_creation_result BEFORE INSERT ON monura_household_audit FOR EACH ROW EXECUTE FUNCTION fail_creation_result()");
    await expect(createUser(actor, account)).rejects.toThrow("may have been created");
    expect(provider).toHaveBeenCalledTimes(2);
    expect((await pool.query("SELECT * FROM monura_household_audit WHERE action='identity.creation.requested'")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_audit WHERE action='identity.creation.finished'")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
  });

  it("rolls back creation, module assignments and directory identity import on audit failure", async () => {
    await fixture(); syntheticDirectory();
    const record = await getHouseholdAdministration(actor, household);
    await failAudit();
    await expect(createHousehold(actor, { name: "Must roll back", moduleIds: ["planning"], reason: "Synthetic test" })).rejects.toThrow("synthetic audit failure");
    await expect(assignDirectoryMembership(actor, { householdId: household, subject: "synthetic-pre-login", revision: record.revision, reason: "Synthetic grant" })).rejects.toThrow("synthetic audit failure");
    expect((await pool.query("SELECT * FROM monura_households")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_modules")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_identities WHERE subject = 'synthetic-pre-login'")).rowCount).toBe(0);
  });

  it("serializes concurrent administration forms and rejects stale revisions", async () => {
    await fixture();
    const record = await getHouseholdAdministration(actor, household);
    const results = await Promise.allSettled(["First", "Second"].map(name =>
      renameHousehold(actor, household, { name, revision: record.revision, reason: "Concurrent edit" })));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toContain("household changed");
    expect((await pool.query("SELECT * FROM monura_household_audit WHERE action = 'household.renamed'")).rowCount).toBe(1);
  });

  it.each(["modules", "activation"] as const)("serializes concurrent %s changes and rejects the stale editor", async operation => {
    await fixture();
    const record = await getHouseholdAdministration(actor, household);
    const common = { householdId: household, revision: record.revision, reason: "Concurrent reviewed change" };
    const results = await Promise.allSettled(operation === "modules"
      ? [["planning"], ["budget"]].map(moduleIds => setHouseholdModules(actor, { ...common, moduleIds }))
      : [false, false].map(active => setHouseholdActive(actor, { ...common, active })));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toContain("household changed");
    expect((await pool.query("SELECT * FROM monura_household_audit")).rowCount).toBe(1);
  });

  it("never duplicates a pre-login identity or household membership under concurrent assignment", async () => {
    await fixture(); syntheticDirectory();
    const record = await getHouseholdAdministration(actor, household);
    const input = { householdId: household, subject: "synthetic-pre-login", revision: record.revision, reason: "Explicit grant" };
    const results = await Promise.allSettled([assignDirectoryMembership(actor, input), assignDirectoryMembership(actor, input)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await pool.query("SELECT * FROM monura_identities WHERE subject = 'synthetic-pre-login'")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_audit WHERE action = 'household.membership.granted'")).rowCount).toBe(1);
    const current = await getHouseholdAdministration(actor, household);
    expect(await assignDirectoryMembership(actor, { ...input, revision: current.revision })).toEqual({ changed: false });
  });

  it("allows concurrent explicit A/B grants to the same stable new user without changing other grants", async () => {
    await fixture(); syntheticDirectory();
    const otherHousehold = await createHousehold(actor, { name: "B", moduleIds: [], reason: "Synthetic B" });
    const initial = await getHouseholdAdministration(actor, household);
    await Promise.all([initial, otherHousehold].map(record => assignDirectoryMembership(actor, {
      householdId: record.id, subject: "synthetic-pre-login", revision: record.revision, reason: "Explicit independent grant"
    })));
    expect((await pool.query("SELECT * FROM monura_identities WHERE subject = 'synthetic-pre-login'")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(2);
  });

  it("allows only one simultaneous first-admin bootstrap", async () => {
    const first = request(), second = request(other.subject);
    const [one, two] = await Promise.all([planOperatorAdmin(first), planOperatorAdmin(second)]);
    const results = await Promise.allSettled([applyOperatorAdmin(first, one.planHash), applyOperatorAdmin(second, two.planHash)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await pool.query("SELECT id FROM monura_identities WHERE is_active AND is_instance_admin")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_audit")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
  });

  it.each(["demote", "deactivate"] as const)("preserves one active admin under simultaneous %s operations", async action => {
    await fixture(true);
    const change = action === "demote" ? setInstanceAdmin : setIdentityActive;
    const results = await Promise.allSettled([change(actor, a, false, "A steps down"), change(other, b, false, "B steps down")]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await pool.query("SELECT id FROM monura_identities WHERE is_active AND is_instance_admin")).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM monura_household_audit")).rowCount).toBe(1);
  });

  it("rolls back membership/module/activation/admin changes when their audit insert fails", async () => {
    await fixture();
    const record = await getHouseholdAdministration(actor, household);
    await failAudit();
    await expect(setHouseholdMembership(actor, { householdId: household, identityId: a, active: true, reason: "Self-enrolment" })).rejects.toThrow("synthetic audit failure");
    await expect(setHouseholdModules(actor, { householdId: household, moduleIds: ["planning"], reason: "Module assignment" })).rejects.toThrow("synthetic audit failure");
    await expect(setHouseholdActive(actor, { householdId: household, active: false, revision: record.revision, reason: "Deactivate explicitly" })).rejects.toThrow("synthetic audit failure");
    await expect(setInstanceAdmin(actor, b, true, "Additional administrator")).rejects.toThrow("synthetic audit failure");
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_modules")).rowCount).toBe(0);
    expect((await getHouseholdAdministration(actor, household)).active).toBe(true);
    expect((await pool.query("SELECT is_instance_admin FROM monura_identities WHERE id = $1", [b])).rows).toEqual([{ is_instance_admin: false }]);
  });

  it("restores activation and module changes on audit failure without altering the stored data or B", async () => {
    await fixture();
    const otherHousehold = await createHousehold(actor, { name: "B", moduleIds: ["planning"], reason: "Independent B" });
    await setHouseholdMembership(actor, { householdId: household, identityId: b, active: true, reason: "Keep member" });
    await setHouseholdModules(actor, { householdId: household, moduleIds: ["planning"], reason: "Initial module" });
    await pool.query("CREATE TABLE synthetic_household_records (household_id UUID NOT NULL, content TEXT NOT NULL)");
    await pool.query("INSERT INTO synthetic_household_records VALUES ($1, 'A data'), ($2, 'B data')", [household, otherHousehold.id]);
    const initial = await getHouseholdAdministration(actor, household);
    await setHouseholdActive(actor, { householdId: household, active: false, revision: initial.revision, reason: "Deactivate A" });
    await setHouseholdModules(actor, { householdId: household, moduleIds: [], reason: "Withdraw A module" });
    const inactive = await getHouseholdAdministration(actor, household);
    await failAudit();
    await expect(setHouseholdActive(actor, { householdId: household, active: true, revision: inactive.revision, reason: "Must roll back" })).rejects.toThrow("synthetic audit failure");
    await expect(setHouseholdModules(actor, { householdId: household, moduleIds: ["planning"], revision: inactive.revision, reason: "Must roll back" })).rejects.toThrow("synthetic audit failure");
    expect(await getHouseholdAdministration(actor, household)).toEqual(inactive);
    await pool.query("DROP TRIGGER reject_admin_audit ON monura_household_audit");
    await setHouseholdModules(actor, { householdId: household, moduleIds: ["planning"], revision: inactive.revision, reason: "Restore A module" });
    const reassigned = await getHouseholdAdministration(actor, household);
    await setHouseholdActive(actor, { householdId: household, active: true, revision: reassigned.revision, reason: "Reactivate A" });
    expect(await getHouseholdAdministration(actor, household)).toMatchObject({ active: true, moduleIds: initial.moduleIds, members: initial.members });
    expect(await getHouseholdAdministration(actor, otherHousehold.id)).toEqual(otherHousehold);
    expect((await pool.query("SELECT * FROM synthetic_household_records ORDER BY content")).rows).toEqual([
      { household_id: household, content: "A data" }, { household_id: otherHousehold.id, content: "B data" }
    ]);
  });

  it("rolls back first-admin creation and recovery/reactivation when auditing fails", async () => {
    const input = request(), plan = await planOperatorAdmin(input);
    await failAudit();
    await expect(applyOperatorAdmin(input, plan.planHash)).rejects.toThrow("synthetic audit failure");
    expect((await pool.query("SELECT * FROM monura_identities")).rowCount).toBe(0);
    await pool.query("INSERT INTO monura_identities (id, issuer, subject, is_active) VALUES ($1, $2, $3, FALSE)", [a, issuer, actor.subject]);
    const recovery = { ...request(actor.subject, "recover"), reactivate: true };
    const recoveryPlan = await planOperatorAdmin(recovery);
    await expect(applyOperatorAdmin(recovery, recoveryPlan.planHash)).rejects.toThrow("synthetic audit failure");
    expect((await pool.query("SELECT is_active, is_instance_admin FROM monura_identities")).rows).toEqual([{ is_active: false, is_instance_admin: false }]);
  });

  it("keeps concurrent self-enrolment unique and audits only the effective change", async () => {
    await fixture();
    const input = { householdId: household, identityId: a, active: true, reason: "Explicit self-enrolment" };
    const results = await Promise.all([setHouseholdMembership(actor, input), setHouseholdMembership(actor, input)]);
    expect(results.filter(result => result.changed)).toHaveLength(1);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(1);
    expect((await pool.query("SELECT actor_identity_id, details FROM monura_household_audit")).rows).toEqual([
      expect.objectContaining({ actor_identity_id: a, details: expect.objectContaining({ selfAssignment: true, identityId: a }) })
    ]);
  });

  it("executes the bundled operator CLI with plan, exact confirmation and preserved account identity", async () => {
    const databaseUrl = new URL(postgresUrl!);
    databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
    const executable = path.join(bundleDirectory, "instance-admin.mjs");
    const env = { ...process.env, MONURA_DB_DSN: databaseUrl.toString(), MONURA_DB_SSLMODE: "disable" };
    const flags = ["--issuer", issuer, "--subject", actor.subject, "--reason", "Synthetic CLI test"];
    const planOutput = await exec(process.execPath, [executable, "plan", "bootstrap", ...flags], { env });
    const plan = JSON.parse(planOutput.stdout);
    expect(plan.activeAdminCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_identities")).rowCount).toBe(0);
    await expect(exec(process.execPath, [executable, "apply", "bootstrap", ...flags], { env })).rejects.toMatchObject({ code: 1 });
    const result = await exec(process.execPath, [executable, "apply", "bootstrap", ...flags, "--confirm-plan", plan.planHash], { env });
    const identityId = JSON.parse(result.stdout).identityId;
    expect((await pool.query("SELECT issuer, subject, is_active, is_instance_admin FROM monura_identities WHERE id = $1", [identityId])).rows).toEqual([
      { ...actor, is_active: true, is_instance_admin: true }
    ]);
    expect((await pool.query("SELECT * FROM monura_legacy_household")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
  });
});
