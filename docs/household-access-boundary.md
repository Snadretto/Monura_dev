# Household access boundary (#56)

Status: 2026-09-27. The Core execution boundary is implemented and tested. Authentication/session
wiring (#57), administrative operations/bootstrap, production module conversions (#59–#61) and
operational provisioning (#63) are still outstanding. This is **not** an enabled multi-household
release. See [the foundation checkpoint](household-tenancy-foundation.md) for schema ownership and
the overall handover. **Noch nicht durch einen Benutzer getestet.**

## Entry and service contracts

`withHouseholdTransaction(sessionSnapshot, moduleId, expectedRevision, callback)` is a trusted Core
entry point, not a public authentication endpoint. #57 must supply `sessionSnapshot` from the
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
8. Invalidates the context, drains submitted SQL, and commits or rolls back. A caught SQL error still
   causes rollback. After rollback failure the connection is discarded rather than returned for reuse.

The context is registered by object identity in a private WeakMap. A copied/deserialized object,
another module's context or a context retained beyond its callback cannot run a query. An
AsyncLocalStorage execution guard prevents opening the ordinary privileged pool from household
callbacks, including nested legacy service/maintenance paths and descendant asynchronous work.
There is no mutable global active household.

All SQL strings remain trusted application code and all user values must be bound parameters. This
API is **not a sandbox for arbitrary SQL or malicious plugins**: deliberately executing `RESET ROLE`,
transaction control, `set_config`, security-definer functions, or creating a separate `pg` connection
is outside the module contract. The process still possesses maintenance credentials. The boundary
protects user requests and helps catch missing SQL filters; it does not isolate data from the server
operator, arbitrary SQL injection or compromised server code. Do not expose any raw-SQL API.

## Database role and row policies

`MONURA_HOUSEHOLD_DB_ROLE` names an operator-provisioned role; it is not a password. An absent value
causes the new transaction path to fail closed. Setting the variable alone does **not** enable
multi-household operation. No role is created or granted automatically by this checkpoint.

The effective domain role must be `NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`,
`NOCREATEROLE`, and `NOREPLICATION`. It needs schema `USAGE` but no schema `CREATE`, table ownership
(including inherited ownership), Core-table access, `TRUNCATE`, `REFERENCES` or `TRIGGER` rights.
Column-level grants are checked too. Grant only required domain DML and sequence usage, not blanket
rights to every table, view, schema or function. #63 must provision/recover these grants and the
maintenance login's ability to assume the role. PostgreSQL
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
runs. Required tables for the requested module must all exist and be protected. The current
production module tables do not yet meet this contract, so this new access path refuses them until
their respective conversions. Existing single-household routes are unchanged in this checkpoint.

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
revision against a new session snapshot is rejected. #57 still needs to make authentication,
session snapshot acquisition and selection/revision updates authoritative and race-safe. #62 must
discard stale UI responses/drafts and synchronize tabs; Core database isolation does not do that.

| Condition | Contract |
| --- | --- |
| Unauthenticated session | Existing auth layer returns 401; it must run before Core household entry. |
| Missing, malformed, copied, expired or stale context | `HouseholdContextError`, HTTP 409 with a reload/select hint. |
| No active identity/membership/household, including a guessed foreign UUID | `HouseholdUnavailableError`, generic HTTP 404 `Not found.` |
| Module unavailable globally or for this household | Existing `ModuleUnavailableError`, same generic 404. |
| Unsafe/missing runtime role, policy drift, unconverted module or forbidden maintenance access | Fail closed; log operational error server-side, generic HTTP 500. Never fall back to legacy global queries. |
| Domain FK/uniqueness/RLS write failure | Transaction rollback; module services must validate/map expected domain conflicts without exposing raw constraint data. |

## Admin/bootstrap decisions still needed before #56 closes

The instance-admin flag is not used as an implicit membership bypass. Whether administration also
grants automatic domain access still requires the explicit product decision requested from the user.
No admin API, first-admin promotion or account lookup by display name/email is enabled here.

The intended operator-only bootstrap/recovery contract is:

1. The operator obtains the exact subject from the configured Keycloak realm through an authorized
   administration channel, and confirms the matching issuer. No browser visitor chooses the target.
2. A local maintenance tool requires explicit target-bound confirmation and an audit reason. It uses
   maintenance credentials, not a household context or a public HTTP route.
3. Under a global Core administration lock, resolve/create only that issuer/subject identity and
   record the administrative grant and audit atomically. An inactive identity requires a separate
   explicit reactivation decision; do not silently reactivate it.
4. Recovery is the same authenticated operator operation, not a password reset, first-login fallback,
   realm-wide membership grant or change of legacy-data ownership.
5. Once administrative product semantics are confirmed, implement and test the tool, last-admin
   protections and audit writes. There is deliberately no fictional runnable bootstrap command in
   this document; the operator tool remains outstanding.

Also confirm whether the later creation form permits a household with no selected modules. The
existing policy's empty effective state remains necessary regardless of that UI decision.

## Tests and handover

`tests/household-context.test.ts` covers invalid contexts, identifier/policy guards, error mapping and
the privileged-execution boundary. `tests/postgres-household-context.test.ts` uses an isolated schema
and uniquely named disposable NOLOGIN role, with intentionally minimal domain fixtures rather than
pretending that Planning/Budget have already been converted. It covers omitted SQL filters, foreign
writes, composite references, membership/assignment changes, A/B concurrency, stale revisions,
pool reuse after commit/rollback, escaped contexts, policy/role/grant drift, `BYPASSRLS`, column-level
Core grants, unvalidated foreign keys and unawaited/caught query failures.

At this checkpoint, 404 regular tests and 38 PostgreSQL tests passed, as did TypeScript and the
production build. Use the disposable-database invocation in the foundation document, now including
`tests/postgres-household-context.test.ts`. Temporary role/schema/container data are cleaned up;
there are no stored passwords or real household/test-account records.

Resume #56 with the outstanding product decision and admin/bootstrap implementation; do not mark it
complete merely because the transaction boundary passes. Then #57 may connect the authenticated
session contract. Existing data ownership still requires the explicit legacy anchor from #63.
