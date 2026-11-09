import { isKnownModuleId, isModuleRuntimeReady, type ModuleId } from "@/lib/modules";
import {
  ensureCoreDatabase, getDatabasePool,
  type DatabaseExecutor, type DatabaseQueryResult, type DatabaseRow
} from "@/lib/server/db";
import { HouseholdContextError, HouseholdUnavailableError, ModuleUnavailableError, PlanningConflictError } from "@/lib/server/errors";
import { assertHouseholdModuleAvailable, resolveHouseholdModuleManifest } from "@/lib/server/households/module-policy";
import { assertHouseholdDatabaseBoundary, quoteDatabaseIdentifier } from "@/lib/server/households/rls";
import type { SubjectIdentity } from "@/lib/server/households/identity";
import { assertOutsideHouseholdWork, runHouseholdWork } from "@/lib/server/households/execution-scope";
import { assertPlanningRuntime, assertRecipesOwnershipReady } from "@/lib/server/core/recipes-handover-state";
import { getModuleOwnedTablesForDatabase } from "@/lib/server/module-data";

import { assertCoordinationLease, coordinationModules, householdMutationKey, type CoordinationPurpose, type HouseholdCoordinationLease } from "./coordination";

declare const contextBrand: unique symbol;
export type HouseholdContext = Readonly<{
  identityId: string;
  householdId: string;
  moduleId: ModuleId;
  availableModuleIds: readonly ModuleId[];
  revision: string;
  [contextBrand]: true;
}>;

// #57 supplies this snapshot from server-owned session state AFTER authentication.
// Never construct it from a request body, header or an unvalidated JWT.
export type HouseholdSessionSnapshot = Readonly<{
  identity: SubjectIdentity;
  householdId: string;
  revision: string;
}>;

type ContextState = {
  database: DatabaseExecutor;
  accepting: boolean;
  pending: Set<Promise<unknown>>;
  failure?: { error: unknown };
  effects: Array<{ commit?: () => Promise<void>; rollback?: () => Promise<void> }>;
  access: "read" | "write";
  signal?: AbortSignal;
  coordination?: HouseholdCoordinationLease;
  separatedPlanning: boolean;
  session: HouseholdSessionSnapshot;
};
const contexts = new WeakMap<HouseholdContext, ContextState>();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function contextState(context: HouseholdContext, moduleId: ModuleId): ContextState {
  const state = context && contexts.get(context);
  if (!state?.accepting || context.moduleId !== moduleId) throw new HouseholdContextError();
  return state;
}

export type HouseholdTransactionOptions = {
  access?: "read" | "write"; signal?: AbortSignal; assertCurrent?: () => void;
  requiredModuleIds?: readonly ModuleId[];
  coordination?: HouseholdCoordinationLease;
};

export function isSeparatedPlanningContext(context: HouseholdContext): boolean {
  return contextState(context, "planning").separatedPlanning;
}

export function householdCoordinationBinding(context: HouseholdContext, purpose?: CoordinationPurpose): HouseholdCoordinationLease | undefined {
  const state = contextState(context, context.moduleId);
  if (state.coordination) assertCoordinationLease(state.coordination, state.session, context.moduleId, purpose);
  else if (purpose) throw new HouseholdContextError();
  return state.coordination;
}

export function assertHouseholdMutation(context: HouseholdContext, moduleId: ModuleId): void {
  const state = contextState(context, moduleId);
  state.signal?.throwIfAborted();
  if (state.access !== "write") throw new HouseholdContextError();
}

// Files and provider work must finish before this transaction releases its role,
// membership locks and captured household. Escaped/forged contexts fail closed.
export function withHouseholdOperation<T>(context: HouseholdContext, moduleId: ModuleId, work: () => Promise<T>): Promise<T> {
  let state: ContextState;
  try { state = contextState(context, moduleId); }
  catch (error) { return Promise.reject(error); }
  const promise = Promise.resolve().then(work);
  state.pending.add(promise);
  void promise.then(() => state.pending.delete(promise), error => {
    state.failure ??= { error }; state.pending.delete(promise);
  });
  return promise;
}

// Register exact, already-authorized file effects. Uploads are removed on SQL
// rollback; deletion waits for COMMIT so rollback never destroys a live attachment.
export function registerHouseholdEffects(context: HouseholdContext, moduleId: ModuleId,
  effects: { commit?: () => Promise<void>; rollback?: () => Promise<void> }): void {
  contextState(context, moduleId).effects.push(effects);
}

async function finishEffects(state: ContextState | undefined, outcome: "commit" | "rollback"): Promise<void> {
  // Cleanup is still domain work. It must not reopen the privileged pool after
  // the main callback's AsyncLocalStorage scope has ended.
  await runHouseholdWork(async () => {
    for (const effect of state?.effects ?? []) {
      try { await effect[outcome]?.(); }
      catch (error) { console.error(`Household file cleanup after ${outcome} failed:`, error); }
    }
  });
}

// A forged/deserialized context, another module's context or an escaped context
// cannot open a query. All domain parameters must be bound, never concatenated.
export function queryHouseholdDatabase<T extends DatabaseRow = DatabaseRow>(
  context: HouseholdContext,
  moduleId: ModuleId,
  sql: string,
  params: readonly unknown[] = []
): Promise<DatabaseQueryResult<T>> {
  const state = context && contexts.get(context);
  if (!state?.accepting || context.moduleId !== moduleId) {
    return Promise.reject(new HouseholdContextError());
  }
  if (state.signal?.aborted) return Promise.reject(state.signal.reason);
  const promise = state.database.query<T>(sql, params);
  state.pending.add(promise);
  // Attach both handlers without hiding a rejection from the caller.
  void promise.then(() => state.pending.delete(promise), error => {
    state.failure ??= { error };
    state.pending.delete(promise);
  });
  return promise;
}

export async function withHouseholdTransaction<T>(
  session: HouseholdSessionSnapshot,
  moduleId: ModuleId,
  expectedRevision: string,
  callback: (context: HouseholdContext) => Promise<T>,
  options: HouseholdTransactionOptions = {}
): Promise<T> {
  assertOutsideHouseholdWork();
  if (!session || !session.identity || !uuid.test(session.householdId) ||
      typeof session.identity.issuer !== "string" || !session.identity.issuer ||
      typeof session.identity.subject !== "string" || !session.identity.subject ||
      typeof session.revision !== "string" || !session.revision ||
      typeof expectedRevision !== "string" || session.revision !== expectedRevision) {
    throw new HouseholdContextError();
  }
  if (!isKnownModuleId(moduleId) || !isModuleRuntimeReady(moduleId)) throw new ModuleUnavailableError();
  const lease = options.coordination ? assertCoordinationLease(options.coordination, session, moduleId) : undefined;
  const required = [...new Set([moduleId, ...(options.requiredModuleIds ?? []), ...(lease ? coordinationModules(lease.purpose) : [])])];
  for (const id of required) if (!isKnownModuleId(id) || !isModuleRuntimeReady(id)) throw new ModuleUnavailableError();
  options.signal?.throwIfAborted();
  // Capture before the first await: a later session switch must not retarget work.
  const { issuer, subject } = session.identity;
  const { householdId, revision } = session;
  const role = process.env.MONURA_HOUSEHOLD_DB_ROLE?.trim() || "";
  if (!role) throw new Error("MONURA_HOUSEHOLD_DB_ROLE is required; privileged fallback is disabled.");
  const quotedRole = quoteDatabaseIdentifier(role); // No privileged fallback.
  await ensureCoreDatabase();
  const connection = await getDatabasePool().connect();
  let transaction = false;
  let discardConnection = false;
  let context: HouseholdContext | undefined;
  let state: ContextState | undefined;
  let released = false, committing = false, waitingForMutex = false;
  const abort = () => {
    if (state) state.accepting = false;
    // node-postgres discards this exact client and destroys its active-query
    // socket. PostgreSQL rolls back and releases locks; no control pool is opened.
    if (!released && !committing) { released = true; discardConnection = true; connection.release(true); }
  };
  const coordinatedOwner = moduleId === "recipes" || moduleId === "planning" || Boolean(lease);
  const signal = coordinatedOwner ? (lease ? AbortSignal.any([...(options.signal ? [options.signal] : []), lease.signal]) : options.signal) : undefined;
  let separatedPlanning = false;
  const checkCurrent = () => { signal?.throwIfAborted(); if (options.coordination) assertCoordinationLease(options.coordination, session, moduleId); options.assertCurrent?.(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) { abort(); signal.throwIfAborted(); }
    if (coordinatedOwner) {
      // Preliminary admission ends before waiting for the mutex. No retained
      // Core row locks can form a revocation cycle with another owner step.
      await connection.query("BEGIN"); transaction = true;
      const admitted = (await connection.query(`SELECT i.id FROM monura_identities i
        JOIN monura_household_memberships m ON m.identity_id=i.id JOIN monura_households h ON h.id=m.household_id
        WHERE i.issuer=$1 AND i.subject=$2 AND h.id=$3 AND i.is_active AND m.is_active AND h.is_active`,
        [issuer, subject, householdId])).rows;
      if (!admitted.length) throw new HouseholdUnavailableError();
      const assigned = (await connection.query<{ module_id: string }>("SELECT module_id FROM monura_household_modules WHERE household_id=$1 AND is_enabled", [householdId])).rows;
      for (const id of required) assertHouseholdModuleAvailable(id, assigned.map(row => row.module_id));
      if (moduleId === "recipes") await assertRecipesOwnershipReady(connection);
      if (moduleId === "planning") separatedPlanning = (await assertPlanningRuntime(connection)) === "separated";
      await connection.query("COMMIT"); transaction = false;
      signal?.throwIfAborted();
    }
    await connection.query("BEGIN");
    transaction = true;
    if ((moduleId === "recipes" || moduleId === "planning") && options.access !== "read" && !lease) {
      await connection.query("SET LOCAL lock_timeout = '5s'");
      waitingForMutex = true;
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [householdMutationKey(householdId)]);
      waitingForMutex = false;
    }
    if (coordinatedOwner) checkCurrent();
    // These locks serialize revocation/deactivation with already-authorized work.
    // They remain held after SET LOCAL ROLE and until domain COMMIT/ROLLBACK.
    const access = await connection.query<{ identity_id: string }>(
      `SELECT i.id AS identity_id
       FROM monura_identities i
       JOIN monura_household_memberships m ON m.identity_id = i.id
       JOIN monura_households h ON h.id = m.household_id
       WHERE i.issuer = $1 AND i.subject = $2 AND h.id = $3
         AND i.is_active AND m.is_active AND h.is_active
       FOR SHARE OF i, m, h`, [issuer, subject, householdId]
    );
    if (!access.rows[0]) throw new HouseholdUnavailableError();
    const assignments = await connection.query<{ module_id: string }>(
      `SELECT module_id FROM monura_household_modules
       WHERE household_id = $1 AND is_enabled ORDER BY module_id FOR SHARE`, [householdId]
    );
    for (const id of required) assertHouseholdModuleAvailable(id, assignments.rows.map(row => row.module_id));
    if (moduleId === "recipes") await assertRecipesOwnershipReady(connection);
    if (moduleId === "planning") separatedPlanning = (await assertPlanningRuntime(connection)) === "separated";
    const schemaResult = await connection.query<{ schema: string }>("SELECT current_schema() AS schema");
    const schema = schemaResult.rows[0]?.schema;
    const quotedSchema = quoteDatabaseIdentifier(schema || "");
    const requiredTables = await getModuleOwnedTablesForDatabase(connection, moduleId);
    // Match policy UUID equality even if a caller supplied uppercase UUID text.
    await connection.query(
      "SELECT set_config('monura.household_id', $1, true), set_config('monura.module_id', $2, true)",
      [householdId.toLowerCase(), moduleId]
    );
    await connection.query(`SET LOCAL search_path TO ${quotedSchema}, pg_catalog, pg_temp`);
    await connection.query(`SET LOCAL ROLE ${quotedRole}`);
    await assertHouseholdDatabaseBoundary(connection, role, schema, moduleId, requiredTables);
    if (coordinatedOwner && options.access === "read") await connection.query("SET TRANSACTION READ ONLY");
    if (coordinatedOwner) checkCurrent();
    context = Object.freeze({
      identityId: access.rows[0].identity_id, householdId: householdId.toLowerCase(), moduleId, revision,
      availableModuleIds: Object.freeze(resolveHouseholdModuleManifest(assignments.rows.map(row => row.module_id)).enabledModuleIds)
    }) as HouseholdContext;
    state = { database: connection, accepting: true, pending: new Set(), effects: [], access: options.access ?? "write", signal, separatedPlanning, coordination: options.coordination, session: Object.freeze({ identity: Object.freeze({ issuer, subject }), householdId, revision }) };
    contexts.set(context, state);
    const result = await runHouseholdWork(() => callback(context!));
    state.accepting = false;
    // Do not release a pooled connection while a callback's unawaited SQL is in flight.
    await Promise.all([...state.pending]);
    if (state.failure) throw state.failure.error;
    signal?.throwIfAborted();
    if (coordinatedOwner) checkCurrent();
    committing = true;
    await connection.query("COMMIT");
    transaction = false;
    await finishEffects(state, "commit");
    return result;
  } catch (error) {
    if (state) {
      state.accepting = false;
      await Promise.allSettled([...state.pending]);
    }
    if (transaction && !released) {
      try { await connection.query("ROLLBACK"); }
      catch { discardConnection = true; }
    }
    if (transaction && !discardConnection) await finishEffects(state, "rollback");
    if (signal?.aborted) throw signal.reason;
    if (waitingForMutex && (error as { code?: string })?.code === "55P03") throw new PlanningConflictError("Household planning is busy. Try again shortly.");
    throw error;
  } finally {
    if (state) state.accepting = false;
    if (context) contexts.delete(context);
    signal?.removeEventListener("abort", abort);
    if (!released) connection.release(discardConnection);
  }
}
