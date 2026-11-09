import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { ensureCoreDatabase, getDatabasePool, setDatabasePoolForTesting, type DatabasePool } from "@/lib/server/db";
import { HouseholdContextError, HouseholdUnavailableError, ModuleUnavailableError } from "@/lib/server/errors";
import {
  queryHouseholdDatabase, withHouseholdTransaction,
  type HouseholdContext, type HouseholdSessionSnapshot
} from "@/lib/server/households/context";
import { householdRowSecurityStatements } from "@/lib/server/households/rls";
import { KEYCLOAK_REALM, KEYCLOAK_URL, KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { setHouseholdActive, setHouseholdMembership, setHouseholdModules } from "@/lib/server/core/administration";
import { getHouseholdAdministration } from "@/lib/server/core/household-administration";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { withHouseholdApiTransaction } from "@/lib/server/households/http";
import { PLANNING_RECIPE_MIGRATION } from "@/lib/server/modules/planning/recipe-migration";
import { PLANNING_MEAL_MIGRATION } from "@/lib/server/modules/planning/meal-migration";
import { PLANNING_STARTER_MIGRATION } from "@/lib/server/modules/planning/starter-migration";

const postgresUrl = process.env.MONURA_TEST_DATABASE_URL;
const describeWithPostgres = postgresUrl ? describe.sequential : describe.skip;
const savedRole = process.env.MONURA_HOUSEHOLD_DB_ROLE;
const savedModules = process.env.MONURA_ENABLED_MODULES;

describeWithPostgres("PostgreSQL household access boundary", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const schema = `monura_scope_${suffix}`;
  const role = `monura_scope_role_${suffix}`;
  const a = randomUUID(), b = randomUUID(), alice = randomUUID(), bob = randomUUID();
  const issuer = `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
  let admin: Pool;
  let pool: Pool;
  const sessionIds: string[] = [];

  async function browserSession() {
    const id = await createSession({ access_token: "synthetic", expires_in: 3600 },
      { username: "alice", displayName: "Synthetic Alice", email: "alice@example.invalid" }, { issuer, subject: "alice" }, "synthetic-nonce");
    sessionIds.push(id);
    const initial = (await getActiveSession(id)).session!;
    await selectSessionHousehold(id, a, initial.revision);
    const selected = (await getActiveSession(id)).session!;
    const origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
    const request = () => new NextRequest(`${origin}/api/synthetic-planning`, { method: "POST", headers: {
      cookie: `monura_session=${id}`, origin, "X-Monura-CSRF": selected.csrfToken, "X-Monura-Context": selected.revision
    } });
    return { id, selected, request };
  }

  afterEach(() => { for (const id of sessionIds.splice(0)) removeSession(id); });

  function session(householdId: string = a, subject = "alice"): HouseholdSessionSnapshot {
    return { identity: { issuer, subject }, householdId, revision: `revision-${householdId}` };
  }

  function inHousehold<T>(household: string, callback: (context: HouseholdContext) => Promise<T>, subject = "alice") {
    const snapshot = session(household, subject);
    return withHouseholdTransaction(snapshot, "planning", snapshot.revision, callback);
  }

  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  }

  beforeAll(async () => {
    admin = new Pool({ connectionString: postgresUrl, ssl: false, max: 4 });
    pool = new Pool({ connectionString: postgresUrl, ssl: false, max: 4, options: `-c search_path=${schema}` });
    // Unique disposable NOLOGIN role, never a production identity or login.
    await admin.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`);
  });

  beforeEach(async () => {
    setDatabasePoolForTesting(null);
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    process.env.MONURA_HOUSEHOLD_DB_ROLE = role;
    process.env.MONURA_ENABLED_MODULES = "planning,budget";
    setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    await ensureCoreDatabase();
    await pool.query("INSERT INTO monura_identities (id, issuer, subject) VALUES ($1, $3, 'alice'), ($2, $3, 'bob')", [alice, bob, issuer]);
    await pool.query("INSERT INTO monura_households (id, name) VALUES ($1, 'A'), ($2, 'B')", [a, b]);
    await pool.query("INSERT INTO monura_household_memberships (household_id, identity_id) VALUES ($1, $3), ($2, $3), ($1, $4)", [a, b, alice, bob]);
    await pool.query("INSERT INTO monura_household_modules (household_id, module_id) VALUES ($1, 'planning'), ($2, 'planning')", [a, b]);

    // Deliberately small contract fixtures, NOT the production Planning migration (#59).
    await pool.query(`CREATE TABLE shopping_lists (
      id INTEGER PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id),
      name TEXT NOT NULL, UNIQUE (household_id, id), UNIQUE (household_id, name)
    )`);
    await pool.query(`CREATE TABLE shopping_list_items (
      id INTEGER PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id),
      shopping_list_id INTEGER NOT NULL, name TEXT NOT NULL,
      FOREIGN KEY (household_id, shopping_list_id) REFERENCES shopping_lists(household_id, id)
    )`);
    await pool.query(`CREATE TABLE budget_accounts (
      id INTEGER PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id), name TEXT NOT NULL
    )`);
    for (const [owner, table] of [["planning", "shopping_lists"], ["planning", "shopping_list_items"], ["budget", "budget_accounts"]] as const) {
      for (const statement of householdRowSecurityStatements(owner, table)) await pool.query(statement);
      await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO ${role}`);
    }
    await PLANNING_RECIPE_MIGRATION.up(pool as unknown as DatabasePool);
    await PLANNING_MEAL_MIGRATION.up(pool as unknown as DatabasePool);
    await PLANNING_STARTER_MIGRATION.up(pool as unknown as DatabasePool);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON planning_starter_recipe_imports,planning_starter_ingredient_links TO ${role}`);
    await pool.query(`CREATE TABLE planning_procurement_previews (
      id UUID PRIMARY KEY, household_id UUID NOT NULL REFERENCES monura_households(id),
      run_id UUID NOT NULL,
      FOREIGN KEY (household_id, run_id) REFERENCES planning_procurement_runs(household_id, id)
    )`);
    for (const statement of householdRowSecurityStatements("planning", "planning_procurement_previews")) await pool.query(statement);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON planning_procurement_previews TO ${role}`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON planning_ingredients, planning_recipes, planning_recipe_ingredients TO ${role}`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON planning_meals,planning_meal_ingredients,planning_procurement_runs TO ${role}`);
    await pool.query("INSERT INTO shopping_lists (id, household_id, name) VALUES (1, $1, 'Groceries'), (2, $2, 'Groceries')", [a, b]);
    await pool.query("INSERT INTO budget_accounts (id, household_id, name) VALUES (1, $1, 'Private budget')", [a]);
  });

  afterAll(async () => {
    setDatabasePoolForTesting(null);
    if (savedRole === undefined) delete process.env.MONURA_HOUSEHOLD_DB_ROLE;
    else process.env.MONURA_HOUSEHOLD_DB_ROLE = savedRole;
    if (savedModules === undefined) delete process.env.MONURA_ENABLED_MODULES;
    else process.env.MONURA_ENABLED_MODULES = savedModules;
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  });

  it("isolates reads and writes even when SQL omits the household filter", async () => {
    await inHousehold(a, async context => {
      expect(Object.isFrozen(context)).toBe(true);
      expect((await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows).toEqual([{ id: 1 }]);
      expect((await queryHouseholdDatabase(context, "planning", "SELECT * FROM budget_accounts")).rows).toEqual([]);
      expect((await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Changed' RETURNING id")).rows).toEqual([{ id: 1 }]);
      await expect(queryHouseholdDatabase(context, "budget", "SELECT 1")).rejects.toBeInstanceOf(HouseholdContextError);
      expect(() => getDatabasePool()).toThrow("cannot open privileged");
    });
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 2")).rows).toEqual([{ name: "Groceries" }]);
  });

  it("rolls back an old-session Planning browser write without retargeting after a switch to B", async () => {
    const browser = await browserSession(), entered = deferred(), release = deferred();
    const writing = withHouseholdApiTransaction(browser.request(), "planning", async context => {
      entered.resolve();
      await release.promise;
      expect(context.householdId).toBe(a);
      return (await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Written in A' RETURNING id")).rows;
    });
    try {
      await entered.promise;
      await selectSessionHousehold(browser.id, b, browser.selected.revision);
      await expect(withHouseholdApiTransaction(browser.request(), "planning", async () => { throw new Error("Stale callback executed"); }))
        .rejects.toBeInstanceOf(HouseholdContextError);
    } finally { release.resolve(); }
    await expect(writing).rejects.toBeInstanceOf(HouseholdContextError);
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 1")).rows).toEqual([{ name: "Groceries" }]);
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 2")).rows).toEqual([{ name: "Groceries" }]);
  });

  it("rechecks live membership after browser admission and rejects subsequent revoked requests", async () => {
    const browser = await browserSession(), entered = deferred(), release = deferred();
    const writing = withHouseholdApiTransaction(browser.request(), "planning", async context => {
      entered.resolve(); await release.promise;
      return (await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Before revocation' RETURNING id")).rows;
    });
    await entered.promise;
    const revoke = pool.query("UPDATE monura_household_memberships SET is_active = FALSE WHERE identity_id = $1 AND household_id = $2", [alice, a]);
    release.resolve();
    expect(await writing).toEqual([{ id: 1 }]);
    await revoke;
    await expect(withHouseholdApiTransaction(browser.request(), "planning", async () => { throw new Error("Revoked callback executed"); }))
      .rejects.toBeInstanceOf(HouseholdContextError);
    expect((await getActiveSession(browser.id)).session?.householdId).toBeNull();
  });

  it("binds current browser requests to assigned modules, not forged household headers", async () => {
    const browser = await browserSession(), request = browser.request();
    request.headers.set("X-Monura-Household", b);
    expect(await withHouseholdApiTransaction(request, "planning", async context => {
      expect(context.householdId).toBe(a);
      return (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows;
    })).toEqual([{ id: 1 }]);
    await pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1", [a]);
    await expect(withHouseholdApiTransaction(browser.request(), "planning", async () => true)).rejects.toBeInstanceOf(ModuleUnavailableError);
    const csrf = browser.request(); csrf.headers.set("origin", "https://attacker.invalid");
    await expect(withHouseholdApiTransaction(csrf, "planning", async () => true)).rejects.toThrow("Forbidden");
  });

  it("denies foreign household mutations and rolls back earlier writes", async () => {
    await expect(inHousehold(a, async context => {
      await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Rollback' WHERE id = 1");
      await queryHouseholdDatabase(context, "planning", "INSERT INTO shopping_lists (id, household_id, name) VALUES (3, $1, 'Foreign')", [b]);
    })).rejects.toMatchObject({ code: "42501" });
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 1")).rows).toEqual([{ name: "Groceries" }]);
    await expect(inHousehold(a, async context => {
      await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET household_id = $1 WHERE id = 1", [b]);
    })).rejects.toMatchObject({ code: "42501" });
  });

  it("rejects cross-household references even if a foreign ID is known", async () => {
    await expect(inHousehold(a, async context => {
      await queryHouseholdDatabase(context, "planning",
        "INSERT INTO shopping_list_items (id, household_id, shopping_list_id, name) VALUES (1, $1, 2, 'Foreign parent')", [a]);
    })).rejects.toMatchObject({ code: "23503" });
    expect((await pool.query("SELECT * FROM shopping_list_items")).rows).toEqual([]);
  });

  it("requires active current membership and never treats an admin flag as membership", async () => {
    await pool.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [bob]);
    await expect(inHousehold(b, async () => true, "bob")).rejects.toBeInstanceOf(HouseholdUnavailableError);
    await expect(inHousehold(randomUUID(), async () => true)).rejects.toBeInstanceOf(HouseholdUnavailableError);
    await pool.query("UPDATE monura_household_memberships SET is_active = FALSE WHERE household_id = $1 AND identity_id = $2", [a, alice]);
    await expect(inHousehold(a, async () => true)).rejects.toBeInstanceOf(HouseholdUnavailableError);
    expect(await inHousehold(b, async () => true)).toBe(true);
    await pool.query("UPDATE monura_households SET is_active = FALSE WHERE id = $1", [b]);
    await expect(inHousehold(b, async () => true)).rejects.toBeInstanceOf(HouseholdUnavailableError);
    await pool.query("UPDATE monura_identities SET is_active = FALSE WHERE id = $1", [bob]);
    await expect(inHousehold(a, async () => true, "bob")).rejects.toBeInstanceOf(HouseholdUnavailableError);
  });

  it("requires current household assignment and global availability", async () => {
    await pool.query("UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1", [a]);
    await expect(inHousehold(a, async () => true)).rejects.toBeInstanceOf(ModuleUnavailableError);
    expect(await inHousehold(b, async () => true)).toBe(true);
    process.env.MONURA_ENABLED_MODULES = "budget";
    await expect(inHousehold(b, async () => true)).rejects.toBeInstanceOf(ModuleUnavailableError);
  });

  it("gives an admin domain access only after explicit audited self-enrolment, and removes it on revocation", async () => {
    await pool.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [bob]);
    const actor = { issuer, subject: "bob" };
    await expect(inHousehold(b, async () => true, "bob")).rejects.toBeInstanceOf(HouseholdUnavailableError);
    await setHouseholdMembership(actor, { householdId: b, identityId: bob, active: true, reason: "Explicit admin self-enrolment" });
    expect(await inHousehold(b, async context => (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows, "bob"))
      .toEqual([{ id: 2 }]);
    expect((await pool.query("SELECT actor_identity_id, details FROM monura_household_audit WHERE household_id = $1", [b])).rows[0])
      .toMatchObject({ actor_identity_id: bob, details: { selfAssignment: true, identityId: bob, after: true } });
    await setHouseholdMembership(actor, { householdId: b, identityId: bob, active: false, reason: "Explicit admin withdrawal" });
    await expect(inHousehold(b, async () => true, "bob")).rejects.toBeInstanceOf(HouseholdUnavailableError);
    expect(await inHousehold(a, async () => true, "bob")).toBe(true);
  });

  it("does not reuse a context outside its transaction or accept a copied context", async () => {
    let escaped!: HouseholdContext;
    await inHousehold(a, async context => {
      escaped = context;
      await expect(queryHouseholdDatabase({ ...context }, "planning", "SELECT 1")).rejects.toBeInstanceOf(HouseholdContextError);
    });
    await expect(queryHouseholdDatabase(escaped, "planning", "SELECT 1")).rejects.toBeInstanceOf(HouseholdContextError);
  });

  it("keeps simultaneous A/B transactions separate", async () => {
    const enteredA = deferred(), enteredB = deferred();
    const results = await Promise.all([
      inHousehold(a, async context => {
        enteredA.resolve(); await enteredB.promise;
        return (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows;
      }),
      inHousehold(b, async context => {
        enteredB.resolve(); await enteredA.promise;
        return (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows;
      })
    ]);
    expect(results).toEqual([[{ id: 1 }], [{ id: 2 }]]);
  });

  it("restores role/settings on the same pooled connection after commit and rollback", async () => {
    const single = new Pool({ connectionString: postgresUrl, ssl: false, max: 1, options: `-c search_path=${schema}` });
    setDatabasePoolForTesting(single as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
    try {
      await ensureCoreDatabase();
      const initial = (await single.query("SELECT pg_backend_pid() AS pid, current_user AS role")).rows[0];
      await inHousehold(a, async context => { await queryHouseholdDatabase(context, "planning", "SELECT 1"); });
      await expect(inHousehold(b, async () => { throw new Error("abort"); })).rejects.toThrow("abort");
      const reused = (await single.query(`SELECT pg_backend_pid() AS pid, current_user AS role,
        NULLIF(current_setting('monura.household_id', true), '') AS household,
        NULLIF(current_setting('monura.module_id', true), '') AS module`)).rows[0];
      expect(reused).toEqual({ ...initial, household: null, module: null });
      expect(await inHousehold(b, async context => (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows)).toEqual([{ id: 2 }]);
    } finally {
      setDatabasePoolForTesting(pool as unknown as DatabasePool, { advisoryLocks: true, schemaValidation: true });
      await single.end();
    }
  });

  it.each(["membership", "assignment", "household", "identity"] as const)(
    "serializes %s revocation with an already-authorized transaction", async target => {
    const changes = {
      membership: { sql: "UPDATE monura_household_memberships SET is_active = FALSE WHERE household_id = $1 AND identity_id = $2", params: [a, alice] },
      assignment: { sql: "UPDATE monura_household_modules SET is_enabled = FALSE WHERE household_id = $1", params: [a] },
      household: { sql: "UPDATE monura_households SET is_active = FALSE WHERE id = $1", params: [a] },
      identity: { sql: "UPDATE monura_identities SET is_active = FALSE WHERE id = $1", params: [alice] }
    };
    const change = changes[target];
    const entered = deferred(), finish = deferred();
    const running = inHousehold(a, async context => {
      entered.resolve(); await finish.promise;
      await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Before revocation' WHERE id = 1");
    });
    await entered.promise;
    const revoker = await pool.connect();
    try {
      await revoker.query("BEGIN");
      await revoker.query("SET LOCAL lock_timeout = '100ms'");
      await expect(revoker.query(change.sql, change.params))
        .rejects.toMatchObject({ code: "55P03" });
      await revoker.query("ROLLBACK");
    } finally {
      finish.resolve(); revoker.release();
    }
    await running;
    await pool.query(change.sql, change.params);
    await expect(inHousehold(a, async () => true)).rejects.toBeInstanceOf(
      target === "assignment" ? ModuleUnavailableError : HouseholdUnavailableError
    );
  });

  it("never silently retargets a captured session after switching households", async () => {
    const snapshot = { ...session(a) }, oldRevision = snapshot.revision;
    const work = withHouseholdTransaction(snapshot, "planning", oldRevision, async context =>
      (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows);
    snapshot.householdId = b; snapshot.revision = "new-revision";
    expect(await work).toEqual([{ id: 1 }]);
    await expect(withHouseholdTransaction(snapshot, "planning", oldRevision, async () => true))
      .rejects.toBeInstanceOf(HouseholdContextError);
  });

  it.each(["assignment", "household"] as const)("waits for admitted writes before administrative %s deactivation and restores the same data", async target => {
    await pool.query("UPDATE monura_identities SET is_instance_admin = TRUE WHERE id = $1", [alice]);
    const actor = { issuer, subject: "alice" };
    const browser = await browserSession();
    const record = await getHouseholdAdministration(actor, a);
    const entered = deferred(), finish = deferred();
    const running = inHousehold(a, async context => {
      entered.resolve(); await finish.promise;
      await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Before admin deactivation' WHERE id = 1");
    });
    await entered.promise;
    const input = { householdId: a, revision: record.revision, reason: "Withdraw A access" };
    const change = target === "assignment"
      ? setHouseholdModules(actor, { ...input, moduleIds: [] })
      : setHouseholdActive(actor, { ...input, active: false });
    try {
      const query = target === "assignment" ? "UPDATE monura_household_modules SET is_enabled%" : "UPDATE monura_households SET is_active%";
      await vi.waitFor(async () => {
        const result = await admin.query<{ blocked: boolean }>(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND query LIKE $1) AS blocked`, [query]);
        expect(result.rows[0].blocked).toBe(true);
      }, { timeout: 5000 });
    } finally {
      finish.resolve();
      await Promise.all([running, change]);
    }
    await expect(inHousehold(a, async () => true)).rejects.toBeInstanceOf(
      target === "assignment" ? ModuleUnavailableError : HouseholdUnavailableError
    );
    await expect(withHouseholdApiTransaction(browser.request(), "planning", async () => true)).rejects.toBeInstanceOf(
      target === "assignment" ? ModuleUnavailableError : HouseholdContextError
    );
    expect(await inHousehold(b, async context => (await queryHouseholdDatabase(context, "planning", "SELECT name FROM shopping_lists")).rows)).toEqual([{ name: "Groceries" }]);
    const revoked = await getHouseholdAdministration(actor, a);
    if (target === "assignment") await setHouseholdModules(actor, { ...input, revision: revoked.revision, moduleIds: ["planning"] });
    else await setHouseholdActive(actor, { ...input, revision: revoked.revision, active: true });
    expect(await inHousehold(a, async context => (await queryHouseholdDatabase(context, "planning", "SELECT name FROM shopping_lists")).rows)).toEqual([{ name: "Before admin deactivation" }]);
  });

  it("denies all rows for the runtime role without transaction-local context", async () => {
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query(`SET LOCAL ROLE ${role}`);
      expect((await connection.query("SELECT * FROM shopping_lists")).rows).toEqual([]);
      await expect(connection.query("INSERT INTO shopping_lists (id, household_id, name) VALUES (3, $1, 'Denied')", [a]))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await connection.query("ROLLBACK"); connection.release();
    }
  });

  it("rejects missing/unsafe roles and incomplete or changed tenant schemas", async () => {
    delete process.env.MONURA_HOUSEHOLD_DB_ROLE;
    await expect(inHousehold(a, async () => true)).rejects.toThrow("privileged fallback is disabled");
    process.env.MONURA_HOUSEHOLD_DB_ROLE = (await pool.query("SELECT current_user AS role")).rows[0].role;
    await expect(inHousehold(a, async () => true)).rejects.toThrow("restricted NOLOGIN");
    process.env.MONURA_HOUSEHOLD_DB_ROLE = role;
    await pool.query("ALTER TABLE shopping_lists DISABLE ROW LEVEL SECURITY");
    await expect(inHousehold(a, async () => true)).rejects.toThrow("missing or unsafe");
    await pool.query("ALTER TABLE shopping_lists ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER POLICY monura_household_boundary ON shopping_lists USING (true)");
    await expect(inHousehold(a, async () => true)).rejects.toThrow("missing or unsafe");
  });

  it("refuses a role with Core access or a non-composite domain foreign key", async () => {
    await pool.query(`GRANT SELECT ON monura_identities TO ${role}`);
    await expect(inHousehold(a, async () => true)).rejects.toThrow("monura_identities");
    await pool.query(`REVOKE SELECT ON monura_identities FROM ${role}`);
    await pool.query(`GRANT SELECT (subject) ON monura_identities TO ${role}`);
    await expect(inHousehold(a, async () => true)).rejects.toThrow("monura_identities");
    await pool.query(`REVOKE SELECT (subject) ON monura_identities FROM ${role}`);
    await pool.query("ALTER TABLE shopping_list_items ADD FOREIGN KEY (shopping_list_id) REFERENCES shopping_lists(id)");
    await expect(inHousehold(a, async () => true)).rejects.toThrow("Unsafe cross-household");
  });

  it("rejects BYPASSRLS and table-wide privileges not covered by row policies", async () => {
    await admin.query(`ALTER ROLE ${role} BYPASSRLS`);
    try {
      await expect(inHousehold(a, async () => true)).rejects.toThrow("restricted NOLOGIN");
    } finally {
      await admin.query(`ALTER ROLE ${role} NOBYPASSRLS`);
    }
    await pool.query(`GRANT TRUNCATE ON shopping_lists TO ${role}`);
    await expect(inHousehold(a, async () => true)).rejects.toThrow("missing or unsafe");
    await pool.query(`REVOKE TRUNCATE ON shopping_lists FROM ${role}`);
    await pool.query("ALTER TABLE shopping_list_items ADD CONSTRAINT unsafe_legacy_fk FOREIGN KEY (household_id, shopping_list_id) REFERENCES shopping_lists(household_id, id) NOT VALID");
    await expect(inHousehold(a, async () => true)).rejects.toThrow("Unsafe cross-household");
  });

  it("keeps a restrictive boundary effective alongside permissive policies", async () => {
    await pool.query("CREATE POLICY extra_permissive ON shopping_lists USING (true) WITH CHECK (true)");
    expect(await inHousehold(a, async context => (await queryHouseholdDatabase(context, "planning", "SELECT id FROM shopping_lists")).rows)).toEqual([{ id: 1 }]);
  });

  it("rolls back even a caught SQL failure and drains unawaited operations", async () => {
    await expect(inHousehold(a, async context => {
      await queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Must roll back' WHERE id = 1");
      await queryHouseholdDatabase(context, "planning", "SELECT * FROM missing_relation").catch(() => undefined);
    })).rejects.toMatchObject({ code: "42P01" });
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 1")).rows).toEqual([{ name: "Groceries" }]);
    await inHousehold(a, async context => {
      void queryHouseholdDatabase(context, "planning", "UPDATE shopping_lists SET name = 'Drained' WHERE id = 1");
    });
    expect((await pool.query("SELECT name FROM shopping_lists WHERE id = 1")).rows).toEqual([{ name: "Drained" }]);
  });
});
