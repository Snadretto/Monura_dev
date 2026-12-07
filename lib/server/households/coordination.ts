import type { ModuleId } from "@/lib/modules";
import { getDatabasePool } from "@/lib/server/db";
import { HouseholdContextError, PlanningConflictError } from "@/lib/server/errors";
import { assertOutsideHouseholdWork } from "./execution-scope";
import { withHouseholdTransaction, type HouseholdSessionSnapshot } from "./context";

const requirements = {
  "stock-purchase": ["planning", "pantry"],
  "stock-cooking": ["recipes", "pantry"],
  "recipes-pantry": ["recipes", "pantry"],
  "recipes-planning": ["planning", "recipes"],
  "recipes-procurement": ["planning", "recipes", "pantry"]
} as const satisfies Record<string, readonly ModuleId[]>;
export type CoordinationPurpose = keyof typeof requirements;
declare const leaseBrand: unique symbol;
export type HouseholdCoordinationLease = Readonly<{ [leaseBrand]: true }>;
type State = { session: HouseholdSessionSnapshot; purpose: CoordinationPurpose; active: boolean; signal: AbortSignal };
const leases = new WeakMap<HouseholdCoordinationLease, State>();
export const householdMutationKey = (id: string) => `monura:recipes-planning:mutation:${id.toLowerCase()}`;
export const coordinationModules = (purpose: CoordinationPurpose): readonly ModuleId[] => [...requirements[purpose]];

export function assertCoordinationLease(lease: HouseholdCoordinationLease, session: HouseholdSessionSnapshot, moduleId: ModuleId, purpose?: CoordinationPurpose) {
  const state = lease && leases.get(lease);
  if (!state?.active || state.signal.aborted || (purpose && state.purpose !== purpose) ||
      !(requirements[state.purpose] as readonly ModuleId[]).includes(moduleId) || state.session.householdId.toLowerCase() !== session.householdId.toLowerCase() ||
      state.session.identity.issuer !== session.identity.issuer || state.session.identity.subject !== session.identity.subject || state.session.revision !== session.revision) throw new HouseholdContextError();
  return Object.freeze({ purpose: state.purpose, signal: state.signal });
}

// Core owns only an advisory-lock transaction, never a domain role or table.
// Every domain step still opens a separate, fully reauthorized owner transaction.
export async function withHouseholdCoordination<T>(session: HouseholdSessionSnapshot, purpose: CoordinationPurpose,
  work: (lease: HouseholdCoordinationLease) => Promise<T>, options: { signal?: AbortSignal; assertCurrent?: () => void } = {}): Promise<T> {
  assertOutsideHouseholdWork();
  const captured = Object.freeze({ ...session, identity: Object.freeze({ ...session.identity }) });
  const required = requirements[purpose];
  await withHouseholdTransaction(captured, required[0], session.revision, async () => undefined,
    { access: "read", requiredModuleIds: required, signal: options.signal, assertCurrent: options.assertCurrent });
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new HouseholdContextError()), 30_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  const connection = await getDatabasePool().connect().catch(error => { clearTimeout(timer); throw error; });
  let released = false, transaction = false;
  const abort = () => { if (!released) { released = true; connection.release(true); } };
  const lease = Object.freeze({}) as HouseholdCoordinationLease;
  const state: State = { session: captured, purpose, active: true, signal };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await connection.query("BEGIN"); transaction = true;
    await connection.query("SET LOCAL lock_timeout = '5s'");
    try { await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [householdMutationKey(captured.householdId)]); }
    catch (error) { if ((error as { code?: string }).code === "55P03") throw new PlanningConflictError("Household planning is busy. Try again shortly."); throw error; }
    signal.throwIfAborted(); options.assertCurrent?.();
    leases.set(lease, state);
    return await work(lease);
  } finally {
    state.active = false; leases.delete(lease); clearTimeout(timer);
    signal.removeEventListener("abort", abort); deadline.abort();
    if (!released) {
      let discard = false;
      if (transaction) try { await connection.query("ROLLBACK"); } catch { discard = true; }
      connection.release(discard);
    }
  }
}
