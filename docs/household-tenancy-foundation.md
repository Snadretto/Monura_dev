# Household tenancy: Core foundation checkpoint

Status: 2026-09-27, foundation and transaction-boundary checkpoints for [#56](https://github.com/Snadretto/Monura_dev/issues/56)
under [#55](https://github.com/Snadretto/Monura_dev/issues/55).

**This is not a tenant-isolated release.** Existing module services, routes, sessions and files still
use the single-household model. Neither issue is complete. Do not enable or advertise production
multi-household operation until the Core boundary and the dependent module/lifecycle work are done.
No user acceptance test has been performed: **Noch nicht durch einen Benutzer getestet.**

## What this checkpoint implements

- An immutable, checksummed Core migration chain, separate from module migrations, executed in the
  existing Core transaction/advisory lock. Schema verification, DDL and ledger recording succeed or
  roll back together. Startup rejects altered payloads, changed ledger entries and unknown versions.
- Persistent UUID-based households, stable identity references, many-to-many memberships,
  household-specific module assignments, an audit storage structure and an explicit legacy-data
  ownership anchor. No identities, households, admins, assignments or legacy owner are seeded.
- Pure identity extraction and module-availability helpers for later integration. They do not
  authenticate a request, create memberships, authorize a household or change existing routes.
- In-memory and real PostgreSQL coverage, including restarts, atomic failure rollback, concurrent
  Core startup, schema drift, relational constraints and preservation across module purge.
- Subsequent checkpoint: authorized transaction-local contexts, current membership/module checks,
  restricted effective database roles, verified forced RLS and composite-reference checks. The
  [household access boundary](household-access-boundary.md) is implemented but deliberately not wired
  into the existing single-household routes/services until the dependent conversion work.

## Data ownership and migration contract

Core owns these objects regardless of enabled modules:

| Table | Purpose and invariant |
| --- | --- |
| `monura_core_migrations` | Contiguous Core versions with immutable names and SHA-256 payload checksums. |
| `monura_module_migrations` | Existing module ledger; its schema and published module payloads are unchanged. |
| `monura_identities` | Unique exact `(issuer, subject)` pair; administrative and active flags do not replace household membership. New rows default to non-admin. |
| `monura_households` | Household UUID, name and active flag. Names are labels, not authorization identifiers. |
| `monura_household_memberships` | One row per `(household_id, identity_id)`, with an active flag; one identity may belong to multiple households. |
| `monura_household_modules` | One row per `(household_id, module_id)`, with an enabled flag. |
| `monura_household_audit` | Storage for actor, target household, action, time and limited JSON details; no audit-writing API exists yet. |
| `monura_legacy_household` | At most one explicit ownership anchor for legacy domain data; empty until a privileged, confirmed upgrade step sets it. |

Foreign keys use `RESTRICT`: deleting a referenced household/identity must not silently cascade
memberships, assignments, the audit or legacy ownership. This does not implement a deletion feature.
The Core inventory is never part of a module's purge allowlist. Purging a disabled module preserves
households and assignments; it is still the existing **instance-wide module purge**, not a new
household purge operation.

Core v1 allows the four currently bundled module IDs. When introducing another module, append a new
Core migration to extend the constraint; never rewrite an already released migration. A database
constraint recognizes IDs but cannot determine which software is installed: the later write service
must also call `validateHouseholdModuleSelection` against the current installation inventory.

Schema postconditions check columns, types, nullability, declared defaults, primary/foreign keys and
required indexes on PostgreSQL. The shared verifier does not yet inspect arbitrary `CHECK` constraint
definitions. Constraint behavior is tested separately; do not interpret these checks as a complete
database integrity/security audit. Future column changes must also make earlier verification
contracts compatible, without changing their migration payloads/checksums.

## Identity and administration

Use exact issuer and subject strings from **validated server-side OIDC authentication**. Never join
memberships on username, email or a client-supplied user ID. The
[OIDC claim-stability contract](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)
explains why the issuer/subject pair, rather than profile fields, identifies an account.
`subjectIdentityFromValidatedClaims` validates/extracts that pair; it is not a JWT signature, audience,
expiry or nonce validator. Wiring it into authentication belongs to the following work.

The stored `is_instance_admin` flag is inert at this checkpoint. There is no first-visitor promotion,
bootstrap credential, test login, implicit realm-wide membership or new admin endpoint. Keycloak
continues to own passwords and authentication.

Before an admin API is exposed, settle the proposed distinction between instance administration and
domain access. The safe proposed contract is explicit household membership even for administrators,
with audited membership changes. First-admin bootstrap/recovery must be a separately privileged,
operator-confirmed operation identifying an exact issuer/subject; it must not be an ordinary web
request or a match by display name. The concrete operator workflow is still to be implemented.

## Household module policy

The current image bundles Pantry, Planning, Budget and Vehicles. `getInstalledModuleIds()` reflects
that actual packaging, not `MONURA_ENABLED_MODULES`; changing global enablement does not uninstall
the module. A future selectively packaged/plugin build must supply a real installed registry before
exposing additional catalog entries.

Effective availability is the intersection of installed modules, globally enabled modules and the
active household's enabled assignments. Integrations derive from that same intersection. A new
installation must not automatically assign a module to any household. Global disablement remains
an operational block; household selection never installs or globally enables software.

An empty effective set returns an empty manifest, **not** the legacy global default. This supports
temporary unavailability even if the later creation form requires an initial selection. Whether
the creation form permits zero selected modules is still an open product decision.

The pure helpers consume supplied assignment IDs, not authenticated context. The new transaction
boundary loads and locks current active identity, household, membership and enabled assignments
before applying these helpers. `assertHouseholdModuleAvailable` alone is not an authorization guard.

## Boundary implementation and remaining work

The architectural direction is one PostgreSQL schema with explicit household ownership, not a
database or Keycloak realm per household. Existing tables are deliberately not half-converted here.
The [transaction-boundary contract](household-access-boundary.md) implements the database portion
below; session wiring and production module conversions remain separate, explicitly unfinished work:

1. Trusted authentication resolves the stable identity; server-owned session state binds an active
   household and context revision. Request headers/body/URLs are only selection or revision inputs,
   never evidence of membership. There is no first-household/global fallback.
2. A Core authorization boundary checks current active identity, household, membership and module
   availability. A missing/invalid household fails closed; unavailable domain resources receive
   generic errors without leaking another household's existence. Session/context conflicts must
   reject stale writes, not silently retarget them to the newly selected household.
3. Authorized service work receives a request-local, transaction-bound context on one checked-out
   connection. Membership revocation, household/module deactivation and concurrent writes need
   explicit locking/commit semantics. No module-global mutable household state and no pooled
   connection context leaking into the next request.
4. Each module migration adds ownership to all relevant records; composite foreign keys and
   household-scoped uniqueness prevent foreign-household references. Module services remain within
   their own table/API boundary; references to Core ownership must be explicit. Raw maintenance
   access is a separate privileged path, unavailable to normal domain services.

The selected additional database defense is forced row-level security under a restricted effective
domain role, entered with `SET LOCAL ROLE` inside the authorized Core transaction. It is implemented
and tested in the new access path, **not enabled on the existing production module tables yet**. PostgreSQL
[documents](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) that superusers and `BYPASSRLS`
roles bypass policies, and table owners normally do too unless forced. The installer/runtime role
separation is therefore checked on every authorized transaction: no owner/superuser/`BYPASSRLS` domain
role, no Core or schema-write privileges, validated restrictive policies and composite references.
Maintenance remains a separate privileged execution path, blocked within domain callbacks. PostgreSQL's
[`set_config(..., true)`](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADMIN-SET)
is transaction-local, but setting it alone does not authenticate a household or establish a policy.
PostgreSQL tests cover pool reuse, concurrent A/B work, absent/forged context, cross-household
references and revocation. Actual role provisioning and module migrations remain required before
rollout. This is not a sandbox for arbitrary SQL or compromised server code; see the boundary's
explicit trust model and remaining operator/admin work.

## Existing installations and handover

Plan #63 now: legacy data from every module, including disabled modules, must ultimately map to one
explicitly confirmed original household. Do not infer its owner from whoever logs in first or from
the active household when a disabled module is re-enabled. The empty singleton anchor prepares this
handover without moving existing rows. Initial membership selection, operator bootstrap, backup and
restore, files, pending module migrations and idempotent recovery still need implementation.

Continue in the agreed issue order: #56 Core, #57 login/session, #58 administration, #59
Pantry/Planning, #60 Budget, #61 Vehicles/files/OCR, #62 navigation/switching, #63 operational rollout,
#64 integrated security and acceptance. Keep #55 as the parent tracker. Do not move to #57 on the
basis of this checkpoint or mark #56 complete: the admin-access product decision and operator
bootstrap/recovery implementation still need completion. The transaction-context, RLS and
revocation/concurrency groundwork is now present; existing application routes remain unchanged.

## Verification and limits

Checkpoint results on 2026-09-27: TypeScript and the production build passed; the full suite passed
398 tests with the 19 opt-in PostgreSQL cases skipped, and all 19 then passed against a separate
disposable PostgreSQL 16 container. An initial parallel PostgreSQL run hit the existing Vehicles
test's five-second timeout; the documented serial invocation passed without changing assertions.
The temporary database/container was removed. No push or deployment is part of this checkpoint.

- `npm test -- tests/household-policy.test.ts tests/core-household-migrations.test.ts tests/module-migrations.test.ts tests/module-migration-checksums.test.ts`
- `node_modules/.bin/tsc --noEmit`
- `npm run build`
- Full suite on the development notebook's Node 26: `NODE_OPTIONS=--no-experimental-webstorage npm test`.
  The flag avoids a native WebStorage/jsdom conflict; no application authentication is disabled.
- Real PostgreSQL: set `MONURA_TEST_DATABASE_URL` to a **disposable test database** and run
  `npm test -- tests/postgres-core-household-migrations.test.ts tests/postgres-household-context.test.ts tests/postgres-module-migrations.test.ts tests/postgres-vehicles-periodic-energy.test.ts --no-file-parallelism --testTimeout=30000`.
  Use a separate temporary `MONURA_UPLOAD_ROOT` too. These suites create/drop only random test schemas,
  but should not share a production database. Serial suites avoid unnecessary contention on the
  database-wide migration advisory locks; the Core suite separately tests concurrent startup.

`pg-mem` does not reproduce transaction rollback, locks or the complete PostgreSQL catalogs.
The dedicated Core in-memory suite disables only its AST coverage check to allow repeated
`CREATE TABLE IF NOT EXISTS`; real PostgreSQL tests provide the complementary migration checks.
These tests do not constitute multi-tenant end-to-end or browser acceptance, and no test-user
credentials are part of the source or fixtures.
