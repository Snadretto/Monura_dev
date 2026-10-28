# Instance administration and operator recovery (#56)

Product decision confirmed on 2026-09-28: instance administrators manage authorization but do not
automatically see household domain data. An administrator may explicitly grant themselves household
membership, just as they may assign other users. This is an audited state change, never a side effect
of listing/opening a household. Removing that membership removes data access while retaining the
separate administration capability.

The Core contract and operator CLI are implemented. [#57](household-authentication.md) supplies verified
sessions and a household-independent admin guard. The [#58 UI/directory checkpoint](household-administration-ui.md)
now exposes guarded household creation/rename, membership management, explicit household activation
and later module editing (approved on 2026-10-07). Existing domain modules remain single-household until #59–#61; this is not a multi-tenant
release at that original Core checkpoint. Later module conversion and user approval
are recorded in [household acceptance](household-acceptance.md); current status is in
[the release checkpoint](feature-checkpoint.md).

## Core service contract

`lib/server/core/administration.ts` accepts an issuer/subject actor **already authenticated by the
server**. Never take that actor or a role flag from browser JSON. Every mutation rechecks the current
active local identity and instance-admin flag within its transaction; neither an old session claim,
matching username/email nor selected household is sufficient. Administration needs no active
household or household membership. Domain access still requires both membership and module access.

| Function | Scope |
| --- | --- |
| `setHouseholdMembership` | Explicit grant/revocation for one existing local identity and household; self-assignment is allowed and marked in the audit. The #58 web path requires the current administrative revision. No password/account deletion. |
| `assignDirectoryMembership` | Admin-only exact Keycloak subject lookup outside the DB lock, followed by fresh authorization/revision validation and atomic identity reference, membership and audit. Allows pre-login assignment without name/email fallback. |
| `createUser` | Admin-only new login account via a separate service credential, with committed audit intent/outcome and mandatory password change. No local identity, membership or administrator promotion; see [account creation](user-administration.md). |
| `createHousehold`, `renameHousehold` | Atomic metadata/installed-module creation and revision-protected rename; no implicit membership, global activation or legacy ownership. Empty selection is allowed. |
| `setHouseholdModules` | Validate against installed modules, preserve disabled assignment rows, and update one household without changing global module configuration or domain data. |
| `setHouseholdActive` | Revision-protected, audited availability change for one household; preserve memberships, assignments and domain data. Wait for admitted transactions before deactivation commits. |
| `setInstanceAdmin` | Explicit additional administrative grants/demotions to existing identities. No unauthenticated self-promotion. |
| `setIdentityActive` | Explicit local identity activation/deactivation, not a Keycloak account/password operation. |

All functions require a short audit reason, explicit booleans where applicable and validated UUIDs.
Unknown/inactive actors receive generic HTTP 403. Missing target households return generic 404 after
admin authorization; invalid input or last-admin removal returns 400. Unchanged operations return
`changed: false` and do not create duplicate audit events. Existing inactive identities/households
are not silently reactivated by a membership or administrative grant.

Grant/activation targets must belong to the currently configured OIDC issuer. Old-issuer records are
preserved and may have rights revoked, but they do not count as a usable current-issuer administrator.
The Core last-admin rule protects local state, not provider availability: an account deleted or
disabled independently in Keycloak may still require explicit operator recovery.

`withCoreAdministrationTransaction` uses the shared `monura:core-administration` transaction advisory
lock. Bootstrap, recovery and normal administration use the same lock. Under it, the last active
administrator of the configured issuer cannot be demoted/deactivated, even when two admins attempt
to remove themselves concurrently. Future administrative mutation paths must use this same lock and
guard. Reads that authorize changes also hold row locks; actual membership/identity/assignment updates
cooperate with the domain transaction's share locks and revocation semantics.

Each effective local authorization mutation and its audit event commit atomically. If auditing fails, the permission
change rolls back. Audit data contains the actor (or an explicitly anonymous-to-OIDC operator), target
IDs, before/after flags or module sets, action, timestamp and reason. Do not put passwords, tokens,
unnecessary domain content or other secrets into audit reasons. The log is application audit history,
not a tamper-proof log against the database/server operator.

Normal domain callbacks cannot call administration, operator recovery or the privileged pool. SQL
remains trusted server code; see [the execution boundary](household-access-boundary.md).

## First administrator: operator-only plan/apply

`npm run build` bundles `scripts/instance-admin.ts` to
`.next/standalone/scripts/instance-admin.mjs`. In the standalone Docker image the path is
`/app/scripts/instance-admin.mjs`. Run it only as an authorized installation operator with the same
database and Keycloak configuration as the application. It reads the process environment; it does
not automatically load a local `.env` file. No new password or recovery secret is stored.

Obtain the **exact subject/Keycloak user ID** from the intended account in the configured realm via
an authorized Keycloak administration channel. The CLI checks issuer equality and subject syntax;
it does not query Keycloak's directory or establish that the chosen account exists. Never substitute
an email, display name or username. The #58 directory integration remains separate from this operator-only recovery path.

Review a plan first (replace all example values; do not copy an example subject as a real account):

```sh
node .next/standalone/scripts/instance-admin.mjs plan bootstrap \
  --issuer 'https://identity.example.invalid/realms/monura' \
  --subject 'EXACT_KEYCLOAK_USER_ID' \
  --reason 'Initial instance administrator setup'
```

The plan displays database/schema, issuer/subject, existing identity flags, active-admin count, audit
event count, expected change and `planHash`. Planning initializes/verifies Core tables if necessary
but creates no identity, admin, household, membership, module assignment or legacy-data owner.

Review the intended database and account, then repeat the same arguments with `apply` and the exact
64-character `planHash` from the output:

```sh
node .next/standalone/scripts/instance-admin.mjs apply bootstrap \
  --issuer 'https://identity.example.invalid/realms/monura' \
  --subject 'EXACT_KEYCLOAK_USER_ID' \
  --reason 'Initial instance administrator setup' \
  --confirm-plan 'REPLACE_WITH_THE_REVIEWED_64_CHARACTER_PLAN_HASH'
```

The hash binds the operation, account, reason, reactivation choice, database/schema and current Core
admin/audit state. It is a confirmation mechanism, **not an authorization credential**. A fresh plan
is required if state changes, including intervening grants later reverted to the same flags. It does
not identify a physical server uniquely; the operator must still verify the selected installation.

Bootstrap refuses an existing active administrator for the configured issuer. Two simultaneous
bootstrap attempts cannot both succeed. The tool creates or promotes only the selected identity and
audits with `source: operator-cli` and a null OIDC actor; it does not impersonate the target account.
It does not assign a household, bypass domain guards or change legacy ownership. Additional admins
can be granted through the authenticated Core service; #58's household UI exposes no role-promotion endpoint.

## Recovery and inactive accounts

Use `plan recover` / `apply recover` with the same required issuer, subject, reason and confirmation
arguments. Recovery is explicitly operator-privileged and may add an administrator even if another
Core admin record exists (for example an inaccessible/deleted Keycloak account). It never selects a
target by name/email, creates a password, or promotes the first visitor.

For an **inactive local identity**, add `--reactivate` to both plan and apply. This flag is refused for
bootstrap. Without it an inactive identity is not changed. Reactivation affects Monura's local flag
only; it does not re-enable a disabled Keycloak account. A failed audit rolls back both promotion and
reactivation. A fresh recovery plan for an already active admin applies as a no-op.

Keep operator plan output private: it contains identity references and audit reasons, although not
credentials. No actual accounts were promoted during implementation or verification.

## Tests and handover

Final verification on 2026-09-28: **417 regular tests passed**, plus **all 46 opt-in PostgreSQL
tests passed** on a separate disposable PostgreSQL 16 instance. TypeScript and the production build,
including both maintenance CLI bundles, passed. The first full-suite attempt had one failing existing
Pantry UI assertion; that unchanged suite passed in isolation and the full rerun passed. No UI test
assertions were weakened. The temporary database/container was removed; the running Monura database
was not used. These checks are not browser or human acceptance.

- `tests/core-administration.test.ts`: actor/issuer checks, explicit self-enrolment, last-admin and
  inactive/old-issuer rules, independent module assignments, plan binding, stale plans and no implicit
  membership/admin promotion.
- `tests/instance-admin-cli.test.ts`: strict CLI syntax and confirmation; static prohibition on importing
  the operator recovery path into web/auth/module code.
- `tests/postgres-core-administration.test.ts`: concurrent bootstrap/demotion/deactivation, unique
  self-enrolment, real audit-failure rollback, and execution of the actual bundled CLI against an
  isolated disposable PostgreSQL schema.
- `tests/postgres-household-context.test.ts`: an admin cannot read household B before explicit
  self-enrolment, can afterward through the RLS boundary, and loses access after membership revocation.

The user confirmed that a **new** household may start with zero selected modules. Its members open
Home with a clear empty-module hint. #58 now provides Core web administration with authentication,
CSRF protection and administrative revision checks. Household activation and later module editing
were approved on 2026-10-07 and are exposed through revision-protected, audited web operations.
Disabling assignments or the household preserves data. The original Core handover preceded #59–#64; those modules, operations and acceptance
were subsequently completed and merged via PR #67. See [the checkpoint](feature-checkpoint.md). No push/deployment is implied by Core completion.
