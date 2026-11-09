# Household access boundary (#56)

[#92's coordinator](planning/recipes-module-integrations.md) extends this boundary for
Recipes/Planning: preliminary admission commits before the shared mutex, every owning
step revalidates all required grants/session state, read steps use SQL READ ONLY and
opaque leases/proofs never replace restricted owner contexts. Planning v7 requires its
four retained tables only after complete ledger/schema verification. Production gate
and explicit handover/startup barrier remain unchanged through #93.

Status: 2026-10-10. The Core execution boundary, administrative services, operator bootstrap and
[authentication/session handoff (#57)](household-authentication.md) are implemented and tested.
The [administrative web checkpoint (#58)](household-administration-ui.md) now adds creation/rename,
directory lookup, explicit membership management and approved activation/module editing.
[Pantry/Planning (#59)](pantry-planning-households.md) and [Budget (#60)](budget-households.md) are converted. [Vehicles (#61)](vehicles-households.md) is converted; shell integration (#62) and [operator upgrades (#63)](household-operations.md) are implemented. The household implementation and #64 user acceptance were merged via PR #67.
Current recipe-planning approval and remaining production/device checks are recorded in
[the release handover](planning-acceptance.md). See [the foundation checkpoint](household-tenancy-foundation.md) for schema ownership and
the dated foundation handover; later user approval is recorded in
[household acceptance](household-acceptance.md).

## Entry and service contracts

`withHouseholdTransaction(sessionSnapshot, moduleId, expectedRevision, callback)` is a trusted Core
entry point, not a public authentication endpoint. #57's `withHouseholdApiTransaction` supplies `sessionSnapshot` from the
authenticated, server-owned session; never deserialize it from browser JSON. Its identity is the
validated issuer/subject pair, its household the server-confirmed active selection, and its revision
the current session context revision. The request supplies only `expectedRevision`, allowing a stale
form to be rejected instead of silently targeting a different household.

Before its first await, the entry point captures the values it will use. It then:

1. Rejects invalid/missing selection, stale revision, unknown modules and nested domain transactions.
2. Starts one transaction on one checked-out connection, after Core initialization.
3. Resolves an active identity, membership and household by issuer/subject and household UUID. It
   holds PostgreSQL `FOR SHARE` row locks on those authorization records until transaction completion.
4. Reads/locks enabled household module assignments and applies the shared installed/global/assigned
   intersection. No module default, first household, administrator flag or request-only household
   parameter grants access.
5. Sets transaction-local household/module settings and search path, then uses `SET LOCAL ROLE` to
   enter the explicitly configured restricted domain role. No privileged-role fallback exists.
6. Verifies the role, all accessible relations in the configured schema, their RLS boundaries and
   household foreign keys before handing control to a module callback.
7. Creates a frozen transaction-bound `HouseholdContext`. Domain services call
   `queryHouseholdDatabase(context, theirModuleId, sql, boundParameters)`; they never receive the raw
   connection, commit/release methods or a maintenance executor.
8. Invalidates the context, drains submitted SQL and admitted file/provider work, and commits or rolls back. A caught SQL or file/provider error still
   causes rollback. After rollback failure the connection is discarded rather than returned for reuse.

The context is registered by object identity in a private WeakMap. A copied/deserialized object,
another module's context or a context retained beyond its callback cannot run a query. An
AsyncLocalStorage execution guard prevents opening the ordinary privileged pool from household
callbacks, including nested legacy service/maintenance paths and descendant asynchronous work.
There is no mutable global active household.

#75 adds frozen `availableModuleIds` metadata from the already locked effective
assignment intersection. It grants no additional executor/table access. The optional
[Pantry/Planning integration](planning-pantry-stock.md) uses separate complete
transactions and checks both effective grants in every step, including final Planning
publication after a Pantry read; contexts still authorize exactly one owner.

All SQL strings remain trusted application code and all user values must be bound parameters. This
API is **not a sandbox for arbitrary SQL or malicious plugins**: deliberately executing `RESET ROLE`,
transaction control, `set_config`, security-definer functions, or creating a separate `pg` connection
is outside the module contract. The process still possesses maintenance credentials. The boundary
protects user requests and helps catch missing SQL filters; it does not isolate data from the server
operator, arbitrary SQL injection or compromised server code. Do not expose any raw-SQL API.

## Database role and row policies

#77 additionally verifies SELECT, INSERT, UPDATE and DELETE table privileges for every
required table of the selected module before the callback/backend is entered. Missing
new-table or partial SELECT-only grants fail closed. Existing explicit role provisioning
uses the owning inventory; requests never repair grants or use a privileged fallback.
See [procurement previews](planning-procurement.md) for the additive owning schema.

`MONURA_HOUSEHOLD_DB_ROLE` names an operator-provisioned role; it is not a password. An absent value
causes the new transaction path to fail closed. Setting the variable alone does **not** enable
multi-household operation. The operator-only maintenance verification provisions the role
before installer/update/restore startup; request handlers never create or grant it. See
[Household operations](household-operations.md).

The effective domain role must be `NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`,
`NOCREATEROLE`, and `NOREPLICATION`. It needs schema `USAGE` but no schema `CREATE`, table ownership
(including inherited ownership), Core-table access, `TRUNCATE`, `REFERENCES` or `TRIGGER` rights.
Column-level grants are checked too. Grant only required domain DML and sequence usage, not blanket
rights to every table, view, schema or function. Inherited roles are rejected. #63's explicit
operator verification provisions/rechecks grants and the maintenance login's ability to
assume the role; production startup independently verifies them. PostgreSQL
[SET ROLE](https://www.postgresql.org/docs/16/sql-set-role.html) separates the effective permissions
within the transaction; it is not a separate database or a new credential exposed to a module.

Each converted module table must have:

- A non-null UUID `household_id` with a validated reference to Core's `monura_households(id)`.
- `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`, while remaining owned by maintenance.
- A permissive access policy and the named restrictive `monura_household_boundary` policy for all
  operations and all roles. The restrictive predicate checks both the transaction household UUID
  and the owning module, for reads **and** writes. An absent setting matches no rows.
- Validated composite domain foreign keys pairing the child's and parent's `household_id` in the
  same key position. References to other modules/schemas, single-ID-only domain references and
  unvalidated constraints are rejected. Core household ownership is the sole allowed Core reference.
- Business uniqueness scoped by household; module migrations must supply the actual indexes and
  regression tests. The Core catalog check does not infer every business uniqueness rule.

`householdRowSecurityStatements(moduleId, ownedTable)` supplies canonical migration SQL. Only append
this to a **new** migration after ownership/backfill/key changes; never edit released payloads or run
it as request-time DDL. Extra permissive policies cannot relax the restrictive household predicate.
The runtime verifies the named restrictive policy's exact normalized read/write expressions,
command coverage and public applicability, rather than merely trusting that some policy exists.
PostgreSQL's [row-security documentation](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)
explains the distinction between permissive/restrictive policies and the special privileges of
owners and `BYPASSRLS` roles.

The boundary checks every accessible relation in the selected schema, not just the requested
module: an overbroad grant to Core, an unconverted table or a view is rejected before domain code
runs. Required tables for the requested module must all exist and be protected. All four modules
meet this contract. Home mounts revision-bound module clients through #62. The operator workflow
in #63 confirms legacy ownership, provisions grants and verifies startup; see
[Household operations](household-operations.md).

#92 additionally rechecks the captured server session revision before a Planning/
Recipes HTTP transaction commits. If the session switches while its callback is in
flight, that write rolls back in its original household rather than retargeting or
committing under the old session. The shared mutex prevents queued source/list writes
from holding authorization rows; metadata revocation still serializes at the final
owning transaction's share locks. Other owning modules retain their prior admission
semantics.

## Revocation, switching and errors

The authorization point is acquisition of the active authorization rows' share locks. An already
authorized transaction may finish against its captured household; a conflicting membership
revocation, identity/household deactivation or assignment update waits for it. Once that update
commits, subsequent requests recheck current rows and are denied. Do not cache these grants in a
session. Administrative writes must update/delete the real locked rows within their transaction,
not defer revocation through an unrelated cache.

Transactions must remain short: do not wait for user interaction, external providers or OCR while
holding these locks. Operational timeouts and background execution are part of subsequent rollout
work. Global module configuration is captured at authorization; an admitted operation may finish,
whereas a subsequent operation observes a global disablement. Normal environment changes require
the application's existing restart/configuration lifecycle.

A session switch after admission cannot retarget an in-flight operation. An operation using an old
revision against a new session snapshot is rejected. #57 now provides verified authentication,
synchronous snapshot admission and compare-and-swap selection/revision updates. #62 must
discard stale UI responses/drafts and synchronize tabs; Core database isolation does not do that.

| Condition | Contract |
| --- | --- |
| Unauthenticated session | Existing auth layer returns 401; it must run before Core household entry. |
| Missing, malformed, copied, expired or stale context | `HouseholdContextError`, HTTP 409 with a reload/select hint. |
| No active identity/membership/household, including a guessed foreign UUID | `HouseholdUnavailableError`, generic HTTP 404 `Not found.` |
| Module unavailable globally or for this household | Existing `ModuleUnavailableError`, same generic 404. |
| Unsafe/missing runtime role, policy drift, unconverted module or forbidden maintenance access | Fail closed; log operational error server-side, generic HTTP 500. Never fall back to legacy global queries. |
| Domain FK/uniqueness/RLS write failure | Transaction rollback; module services must validate/map expected domain conflicts without exposing raw constraint data. |

## Confirmed administration and bootstrap contract

Confirmed by the user on 2026-09-28: the instance-admin flag never bypasses household membership.
An admin may explicitly assign themselves membership, with the same atomic audit as other grants.
The new Core administration services enforce this distinction, current administrator authorization,
last-active-admin protection and a shared transaction lock with operator recovery.

The implemented `instance-admin.mjs` CLI uses operator-only plan/apply with target- and state-bound
confirmation for first-admin setup or recovery. It never runs on login or promotes the first visitor.
Inactive identities require explicit recovery/reactivation, and rights/audit commit atomically.
See [instance administration](instance-administration.md) for exact commands, trust assumptions,
concurrency rules; #57 supplies the authenticated guard used by the #58 administration checkpoint.

The user confirmed household creation with no selected modules. The #58 Home view explains that
no module is available, without rejecting the valid household membership or assigning defaults.

## Tests and handover

`tests/household-context.test.ts` covers invalid contexts, identifier/policy guards, error mapping and
the privileged-execution boundary. `tests/postgres-household-context.test.ts` uses an isolated schema
and uniquely named disposable NOLOGIN role, with intentionally minimal domain fixtures rather than
pretending that Planning/Budget have already been converted. It covers omitted SQL filters, foreign
writes, composite references, membership/assignment changes, A/B concurrency, stale revisions,
pool reuse after commit/rollback, escaped contexts, policy/role/grant drift, `BYPASSRLS`, column-level
Core grants, unvalidated foreign keys and unawaited/caught query failures.

At the original 2026-09-27 boundary checkpoint, 404 regular tests and 38 PostgreSQL tests passed, as
did TypeScript and the production build. Use the disposable-database invocation in the foundation document, including
`tests/postgres-household-context.test.ts`. Temporary role/schema/container data are cleaned up;
there are no stored passwords or real household/test-account records.

The Core administration/bootstrap completion and its additional tests are described in
[instance administration](instance-administration.md). The authenticated session contract now follows in
[#57's handover](household-authentication.md); #58's administration now includes approved activation
and module editing. #59–#63 convert all modules, connect navigation and implement operations.
Existing data ownership requires the explicit legacy anchor; the completed #64 acceptance is recorded in
[household acceptance](household-acceptance.md). Later recipe-planning evidence is
recorded separately in [#78](planning-acceptance.md).
