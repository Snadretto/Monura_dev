import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";
import { ensureCoreDatabase, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { setHouseholdMembership, setHouseholdModules, setIdentityActive, setInstanceAdmin } from "@/lib/server/core/administration";
import { planOperatorAdmin, applyOperatorAdmin, type OperatorAdminRequest } from "@/lib/server/core/operator-admin";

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

  it("rolls back membership/module/admin changes when their audit insert fails", async () => {
    await fixture();
    await failAudit();
    await expect(setHouseholdMembership(actor, { householdId: household, identityId: a, active: true, reason: "Self-enrolment" })).rejects.toThrow("synthetic audit failure");
    await expect(setHouseholdModules(actor, { householdId: household, moduleIds: ["planning"], reason: "Module assignment" })).rejects.toThrow("synthetic audit failure");
    await expect(setInstanceAdmin(actor, b, true, "Additional administrator")).rejects.toThrow("synthetic audit failure");
    expect((await pool.query("SELECT * FROM monura_household_memberships")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM monura_household_modules")).rowCount).toBe(0);
    expect((await pool.query("SELECT is_instance_admin FROM monura_identities WHERE id = $1", [b])).rows).toEqual([{ is_instance_admin: false }]);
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
