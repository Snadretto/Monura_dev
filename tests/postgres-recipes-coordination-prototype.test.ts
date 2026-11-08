import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// RM-01 / #87: executable protocol model, deliberately not a production authority.
// Synthetic future Recipes policies; real PostgreSQL roles, RLS, locks and rollback.
// OIDC, production HouseholdContext and the full procurement fingerprint remain RM-02/06.
const describePostgres = process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip;
type Owner = "recipes" | "planning";
type Scope = { household: string; identity: string; revision: string };
type Lease = object;
type Source = Readonly<{ revision: number; amount: number }>;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

describePostgres("Recipes extraction: separate-owner coordination protocol model", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const schema = `rm_protocol_${suffix}`, role = `rm_role_${suffix}`;
  const namespace = `${schema}:recipes-planning`;
  const identity = randomUUID(), a = randomUUID(), b = randomUUID();
  const scope = (household = a): Scope => ({ household, identity, revision: "synthetic-v1" });
  let admin: Pool, pool: Pool;
  const leases = new WeakMap<Lease, { scope: Scope; active: boolean; signal?: AbortSignal }>();
  const proofs = new WeakMap<Source, { lease: Lease; scope: Scope }>();
  const same = (left: Scope, right: Scope) => left.household === right.household && left.identity === right.identity && left.revision === right.revision;

  function leaseState(lease: Lease, captured: Scope) {
    const state = leases.get(lease);
    if (!state?.active || !same(state.scope, captured)) throw new Error("Forged, expired or foreign coordination lease");
    state.signal?.throwIfAborted();
    return state;
  }
  async function lock(client: PoolClient, captured: Scope, timeout = "2s") {
    await client.query("SELECT set_config('lock_timeout', $1, true)", [timeout]);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [namespace, captured.household]);
  }
  async function authorize(client: PoolClient, captured: Scope, owner: Owner, both = false) {
    const row = (await client.query("SELECT * FROM rm_access WHERE household_id=$1 AND identity_id=$2 FOR SHARE", [captured.household, captured.identity])).rows[0];
    if (!row?.active || row.revision !== captured.revision || !row[owner] || both && (!row.recipes || !row.planning)) throw new Error("Access or revision changed");
  }
  async function ownerWork<T>(owner: Owner, captured: Scope, work: (client: PoolClient) => Promise<T>, options: {
    lease?: Lease; readOnly?: boolean; both?: boolean; onClient?: (pid: number) => void; lockTimeout?: string
  } = {}): Promise<T> {
    const lease = options.lease && leaseState(options.lease, captured);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (options.onClient) options.onClient((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      // Critical ordering: waiting writers must not hold Core authorization locks.
      if (!options.readOnly && !lease) await lock(client, captured, options.lockTimeout);
      await authorize(client, captured, owner, options.both || Boolean(lease));
      await client.query("SELECT set_config('monura.household_id',$1,true),set_config('monura.module_id',$2,true)", [captured.household, owner]);
      await client.query(`SET LOCAL ROLE ${role}`);
      const result = await work(client);
      lease?.signal?.throwIfAborted();
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async function coordinate<T>(captured: Scope, work: (lease: Lease) => Promise<T>, signal?: AbortSignal): Promise<T> {
    captured = Object.freeze({ ...captured });
    signal?.throwIfAborted();
    // Short admission completes before the coordinator holds any lock.
    await ownerWork("recipes", captured, async () => true, { readOnly: true, both: true });
    const client = await pool.connect(), lease = Object.freeze({});
    try {
      await client.query("BEGIN"); await client.query(`SET LOCAL ROLE ${role}`);
      await lock(client, captured);
      // The holder owns only the mutex, no Core row locks and no domain SQL context.
      leases.set(lease, { scope: captured, active: true, signal });
      signal?.throwIfAborted();
      const result = await work(lease);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { const state = leases.get(lease); if (state) state.active = false; client.release(); }
  }
  async function source(captured: Scope, lease: Lease): Promise<Source> {
    const result = await ownerWork("recipes", captured, async client => {
      const row = (await client.query("SELECT revision,amount FROM rm_recipe_state WHERE household_id=$1", [captured.household])).rows[0];
      return Object.freeze({ revision: Number(row.revision), amount: Number(row.amount) });
    }, { lease, readOnly: true });
    proofs.set(result, { lease, scope: { ...captured } });
    return result;
  }
  async function confirm(captured: Scope, lease: Lease, proof: Source, token: string, expectedRevision = 1, fail = false) {
    leaseState(lease, captured);
    const admitted = proofs.get(proof);
    if (!admitted || admitted.lease !== lease || !same(admitted.scope, captured)) throw new Error("Untrusted source proof");
    return ownerWork("planning", captured, async client => {
      const existing = (await client.query("SELECT amount FROM rm_receipts WHERE household_id=$1 AND token=$2", [captured.household, token])).rows[0];
      if (existing) return Number(existing.amount);
      if (proof.revision !== expectedRevision) throw new Error("Stale preview");
      await client.query("UPDATE rm_shopping_state SET amount=$1 WHERE household_id=$2", [proof.amount, captured.household]);
      if (fail) throw new Error("Synthetic receipt failure");
      await client.query("INSERT INTO rm_receipts(household_id,token,amount) VALUES($1,$2,$3)", [captured.household, token, proof.amount]);
      return proof.amount;
    }, { lease });
  }
  async function stored(household = a) {
    return { shopping: (await pool.query("SELECT amount FROM rm_shopping_state WHERE household_id=$1", [household])).rows[0].amount,
      receipts: (await pool.query("SELECT * FROM rm_receipts WHERE household_id=$1", [household])).rows.length };
  }
  async function waitForLock(pid: number) {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if ((await admin.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='advisory' AND NOT granted) AS waiting", [pid])).rows[0].waiting) return;
      await new Promise(done => setTimeout(done, 10));
    }
    throw new Error("Writer did not reach the observed PostgreSQL lock wait");
  }

  beforeAll(async () => {
    const url = process.env.MONURA_TEST_DATABASE_URL!;
    admin = new Pool({ connectionString: url, ssl: false, max: 2 });
    pool = new Pool({ connectionString: url, ssl: false, max: 10, options: `-c search_path=${schema} -c statement_timeout=5000` });
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`);
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await pool.query("CREATE TABLE rm_access(household_id uuid PRIMARY KEY,identity_id uuid NOT NULL,revision text NOT NULL,active boolean NOT NULL,recipes boolean NOT NULL,planning boolean NOT NULL)");
    await pool.query("CREATE TABLE rm_recipe_state(household_id uuid PRIMARY KEY,revision integer NOT NULL,amount integer NOT NULL)");
    await pool.query("CREATE TABLE rm_shopping_state(household_id uuid PRIMARY KEY,amount integer NOT NULL)");
    await pool.query("CREATE TABLE rm_receipts(household_id uuid NOT NULL,token uuid NOT NULL,amount integer NOT NULL,PRIMARY KEY(household_id,token))");
    for (const [table, owner] of [["rm_recipe_state", "recipes"], ["rm_shopping_state", "planning"], ["rm_receipts", "planning"]]) {
      await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await pool.query(`CREATE POLICY admission ON ${table} FOR ALL TO PUBLIC USING(true) WITH CHECK(true)`);
      const predicate = `household_id=NULLIF(current_setting('monura.household_id',true),'')::uuid AND current_setting('monura.module_id',true)='${owner}'`;
      await pool.query(`CREATE POLICY boundary ON ${table} AS RESTRICTIVE FOR ALL TO PUBLIC USING(${predicate}) WITH CHECK(${predicate})`);
      await pool.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ${table} TO ${role}`);
    }
  });
  beforeEach(async () => {
    await pool.query("TRUNCATE rm_access,rm_recipe_state,rm_shopping_state,rm_receipts");
    for (const household of [a, b]) {
      await pool.query("INSERT INTO rm_access VALUES($1,$2,'synthetic-v1',true,true,true)", [household, identity]);
      await pool.query("INSERT INTO rm_recipe_state VALUES($1,1,100)", [household]);
      await pool.query("INSERT INTO rm_shopping_state VALUES($1,7)", [household]);
    }
  });
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.query(`DROP ROLE IF EXISTS ${role}`);
    await admin?.end();
  });

  it("uses separate restricted owner transactions and enforces cross-owner/household RLS", async () => {
    await coordinate(scope(), async lease => {
      await ownerWork("recipes", scope(), async client => {
        expect((await client.query("SELECT * FROM rm_shopping_state")).rows).toEqual([]);
        expect((await client.query("SELECT * FROM rm_recipe_state")).rows).toHaveLength(1);
        expect((await client.query("UPDATE rm_recipe_state SET amount=999 WHERE household_id=$1", [b])).rowCount).toBe(0);
        expect((await client.query("SELECT current_user AS name")).rows[0].name).toBe(role);
      }, { lease, readOnly: true });
      await expect(ownerWork("recipes", scope(), client => client.query("INSERT INTO rm_receipts VALUES($1,$2,999)", [a, randomUUID()]), { lease })).rejects.toMatchObject({ code: "42501" });
      const proof = await source(scope(), lease);
      expect(await confirm(scope(), lease, proof, randomUUID())).toBe(100);
    });
    expect(await stored()).toEqual({ shopping: 100, receipts: 1 });
    expect(await stored(b)).toEqual({ shopping: 7, receipts: 0 });
  });
  it("rolls back list writes when saving a receipt fails, then retries exactly once", async () => {
    await coordinate(scope(), async lease => {
      const proof = await source(scope(), lease), token = randomUUID();
      await expect(confirm(scope(), lease, proof, token, 1, true)).rejects.toThrow("receipt failure");
      expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
      expect(await confirm(scope(), lease, proof, token)).toBe(100);
      expect(await confirm(scope(), lease, proof, token)).toBe(100);
    });
    expect(await stored()).toEqual({ shopping: 100, receipts: 1 });
  });
  it("rejects source changes committed before confirmation instead of accepting a stale preview", async () => {
    await ownerWork("recipes", scope(), client => client.query("UPDATE rm_recipe_state SET revision=2,amount=200 WHERE household_id=$1", [a]));
    await coordinate(scope(), async lease => {
      await expect(confirm(scope(), lease, await source(scope(), lease), randomUUID())).rejects.toThrow("Stale preview");
    });
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
  it("serializes a concurrent meal change until after atomic list confirmation", async () => {
    let writer!: Promise<void>;
    await coordinate(scope(), async lease => {
      const proof = await source(scope(), lease), connected = deferred(); let pid = 0;
      writer = ownerWork("recipes", scope(), async client => { await client.query("UPDATE rm_recipe_state SET revision=2,amount=200 WHERE household_id=$1", [a]); },
        { onClient: value => { pid = value; connected.resolve(); } });
      await connected.promise; await waitForLock(pid);
      expect(await confirm(scope(), lease, proof, randomUUID())).toBe(100);
    });
    await writer;
    expect((await pool.query("SELECT amount FROM rm_recipe_state WHERE household_id=$1", [a])).rows[0].amount).toBe(200);
    expect(await stored()).toEqual({ shopping: 100, receipts: 1 });
  });
  it("permits revocation while a writer waits, without a Core-lock/mutex deadlock", async () => {
    let writer!: Promise<unknown>;
    await coordinate(scope(), async lease => {
      const proof = await source(scope(), lease), connected = deferred(); let pid = 0;
      writer = ownerWork("recipes", scope(), async () => { throw new Error("Revoked callback must not run"); },
        { onClient: value => { pid = value; connected.resolve(); } }).then(() => null, error => error);
      await connected.promise; await waitForLock(pid);
      const accessLock = await pool.query("SELECT count(*)::int AS count FROM pg_locks WHERE pid=$1 AND relation='rm_access'::regclass", [pid]);
      expect(accessLock.rows[0].count).toBe(0);
      await pool.query("UPDATE rm_access SET recipes=false,revision='synthetic-v2' WHERE household_id=$1", [a]);
      await expect(confirm(scope(), lease, proof, randomUUID())).rejects.toThrow("Access or revision changed");
    });
    expect((await writer as Error).message).toBe("Access or revision changed");
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
  it("aborts between owner steps without writing a list or receipt", async () => {
    const controller = new AbortController();
    await coordinate(scope(), async lease => {
      const proof = await source(scope(), lease); controller.abort();
      await expect(confirm(scope(), lease, proof, randomUUID())).rejects.toThrow();
    }, controller.signal);
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
  it("rejects forged, cross-household, cross-scope and expired leases/proofs", async () => {
    let expired!: Lease;
    await coordinate(scope(), async lease => {
      expired = lease;
      const proof = await source(scope(), lease);
      await expect(confirm(scope(), {}, proof, randomUUID())).rejects.toThrow("lease");
      await expect(confirm(scope(b), lease, proof, randomUUID())).rejects.toThrow("lease");
      await expect(confirm({ ...scope(), identity: randomUUID() }, lease, proof, randomUUID())).rejects.toThrow("lease");
      await expect(confirm({ ...scope(), revision: "synthetic-v2" }, lease, proof, randomUUID())).rejects.toThrow("lease");
      await expect(confirm(scope(), lease, { ...proof }, randomUUID())).rejects.toThrow("source proof");
    });
    await expect(source(scope(), expired)).rejects.toThrow("lease");
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
  it("rolls back a target write if cancellation arrives before its commit", async () => {
    const controller = new AbortController();
    await coordinate(scope(), async lease => {
      await expect(ownerWork("planning", scope(), async client => {
        await client.query("UPDATE rm_shopping_state SET amount=999 WHERE household_id=$1", [a]);
        controller.abort();
      }, { lease })).rejects.toThrow();
    }, controller.signal);
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
  it("bounds lock waits and allows a different household to write independently", async () => {
    await coordinate(scope(), async () => {
      await expect(ownerWork("recipes", scope(), async () => true, { lockTimeout: "100ms" })).rejects.toMatchObject({ code: "55P03" });
      await ownerWork("recipes", scope(b), client => client.query("UPDATE rm_recipe_state SET amount=222 WHERE household_id=$1", [b]));
    });
    expect((await pool.query("SELECT amount FROM rm_recipe_state WHERE household_id=$1", [b])).rows[0].amount).toBe(222);
    expect(await stored()).toEqual({ shopping: 7, receipts: 0 });
  });
});
