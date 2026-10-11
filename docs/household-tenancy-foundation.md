# Household tenancy: Core foundation checkpoint

Status: 2026-09-28, Core foundation, transaction boundary and administration for [#56](https://github.com/Snadretto/Monura_dev/issues/56)
under [#55](https://github.com/Snadretto/Monura_dev/issues/55).

**This is not a tenant-isolated release.** Pantry/Planning are now [converted](pantry-planning-households.md);
Budget is [converted](budget-households.md) by #60; Vehicles and private files are [converted](vehicles-households.md) by #61. The subsequent [#57 authentication checkpoint](household-authentication.md)
connects household-aware sessions but blocks legacy domain routes and client mounting. Core completion
does not complete the parent issue. Do not enable or advertise production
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
  [household access boundary](household-access-boundary.md) is implemented and wired
  into Pantry/Planning by #59, Budget by #60 and Vehicles by #61; module Home and safe switching are connected through #62.
- Confirmed admin/domain separation with explicit audited self-enrolment, serialized Core permission
  changes, last-admin protection and an operator-only plan/apply bootstrap/recovery CLI. See
  [instance administration](instance-administration.md); no real admin grant was performed.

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
| `monura_household_audit` | Actor, target household, action, time and limited details; Core admin changes and operator recovery write their audits in the same transaction. |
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
expiry or nonce validator. The verified OIDC authentication flow in #57 now uses this extractor
after token validation; see [the session contract](household-authentication.md).

The user confirmed on 2026-09-28 that admins require explicit household membership for domain data,
but may grant themselves that membership. Core services now check the current admin flag for
authorization changes and audit explicit grants, including self-enrolment. Domain access remains
separate. There is no first-visitor promotion, default credential or implicit realm-wide membership.
The [#58 Core admin UI](household-administration-ui.md) exposes only authenticated administration;
operator recovery is never exposed through HTTP. Keycloak owns passwords and authentication.

The [operator-only CLI](instance-administration.md) implements first-admin bootstrap/recovery using
an exact configured issuer/subject, reviewed plan hash and explicit reactivation where needed.
Permission and audit writes are atomic, concurrent changes are serialized, and the last current-issuer
active administrator cannot be removed through the normal admin service. Session wiring is now in
#57; #58's admin routes/UI include the approved module editing and household activation operations.
No existing account was promoted as part of development.

## Household module policy

The current image bundles Pantry, Planning, Budget and Vehicles. `getInstalledModuleIds()` reflects
that actual packaging, not `MONURA_ENABLED_MODULES`; changing global enablement does not uninstall
the module. A future selectively packaged/plugin build must supply a real installed registry before
exposing additional catalog entries.

Effective availability is the intersection of installed modules, globally enabled modules and the
active household's enabled assignments. Integrations derive from that same intersection. A new
installation must not automatically assign a module to any household. Global disablement remains
an operational block; household selection never installs or globally enables software.

An empty effective set returns an empty manifest, **not** the legacy global default. The user has
confirmed that the creation form permits zero selected modules. Members can log in to Home and see
an empty-module hint. This also handles temporary global unavailability without granting substitutes.

The pure helpers consume supplied assignment IDs, not authenticated context. The new transaction
boundary loads and locks current active identity, household, membership and enabled assignments
before applying these helpers. `assertHouseholdModuleAvailable` alone is not an authorization guard.

## Boundary implementation and remaining work

The architectural direction is one PostgreSQL schema with explicit household ownership, not a
database or Keycloak realm per household. Existing tables are deliberately not half-converted here.
The [transaction-boundary contract](household-access-boundary.md) implements the database portion
below; session wiring is implemented in #57 and production module conversions remain unfinished work:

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
explicit trust model and the remaining integrated acceptance. Operator role provisioning and
first-household confirmation are documented in [Household operations](household-operations.md).

## Existing installations and handover

#63 implements the [operator upgrade contract](household-operations.md): explicit first-household,
administrator and member subjects; initial inheritance of the previous global module selection;
atomic anchor/audit confirmation and repeatable backfills. Disabled legacy data/files require an
anchor before application start without being initialized. Later activation always uses that
persisted original owner. Backup/restore and restricted-role provisioning are verified before
traffic release; a retry never replays revoked access or retargets legacy data.

Continue in the agreed issue order: #56 Core, #57 login/session, #58 administration, #59
Pantry/Planning, #60 Budget, #61 Vehicles/files/OCR, #62 navigation/switching, #63 operational rollout,
#64 integrated security and acceptance. Keep #55 as the parent tracker. The Core scope now includes
the confirmed admin rule and operator recovery in addition to schema, RLS and authorization services.
The subsequent #57 implementation provides verified sessions and blocks unsafe legacy domain routes;
The #58–#63 implementations are retained; next is the separately requested #64 acceptance.
No partially isolated multi-household operation may be released.
Empty-module household creation is explicitly confirmed and implemented in #58, not inferred
silently from the Core policy. Later module editing and household activation were explicitly approved
and implemented on 2026-10-07.

## Verification and limits

Checkpoint results on 2026-09-27: TypeScript and the production build passed; the full suite passed
398 tests with the 19 opt-in PostgreSQL cases skipped, and all 19 then passed against a separate
disposable PostgreSQL 16 container. An initial parallel PostgreSQL run hit the existing Vehicles
test's five-second timeout; the documented serial invocation passed without changing assertions.
The temporary database/container was removed. No push or deployment is part of this checkpoint.

The final 2026-09-28 Core verification passed 417 regular tests and all 46 PostgreSQL tests, plus
TypeScript and the production build. See [instance administration](instance-administration.md#tests-and-handover)
for the new safety checks and the first-run UI test failure followed by successful reruns.

- `npm test -- tests/household-policy.test.ts tests/core-household-migrations.test.ts tests/module-migrations.test.ts tests/module-migration-checksums.test.ts`
- `npm run typecheck`
- `npm run build`
- Full suite: `npm test`. The test runner handles the development notebook's Node 26
  native WebStorage/jsdom conflict without disabling application authentication.
- Real PostgreSQL: set `MONURA_TEST_DATABASE_URL` to a **disposable test database** and run
  `npm run test:postgres`; [development guidance](development.md) owns selection and timeouts.
  Use a separate temporary `MONURA_UPLOAD_ROOT` too. These suites create/drop only random test schemas,
  but should not share a production database. Serial suites avoid unnecessary contention on the
  database-wide migration advisory locks; the Core suite separately tests concurrent startup.

`pg-mem` does not reproduce transaction rollback, locks or the complete PostgreSQL catalogs.
The dedicated Core in-memory suite disables only its AST coverage check to allow repeated
`CREATE TABLE IF NOT EXISTS`; real PostgreSQL tests provide the complementary migration checks.
These tests do not constitute multi-tenant end-to-end or browser acceptance, and no test-user
credentials are part of the source or fixtures.
