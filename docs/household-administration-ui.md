# Household administration checkpoint (#58)

Current status: 2026-10-25. The administration UI, directory integration, later module
changes and household activation are implemented. All four domain modules have since
been converted; #55/#64 were accepted and merged via PR #67. The earlier technical
verification below is retained as dated evidence. See
[current release status](feature-checkpoint.md) for subsequent acceptance and limits.

## Confirmed behavior

The user explicitly confirmed that a new household may have **zero assigned modules**. Its members
can log in normally and open Home, where “No modules available” explains the empty workspace. This
is different from “No household assigned”: membership is valid even without modules. Global module
availability can also produce an empty effective manifest; no default module is substituted.

Implemented: list, create and rename households; choose installed modules at creation; search
existing Keycloak users, explicitly grant membership (including before first login), and revoke
only a selected household membership. No implicit membership for the creator, local identity
reactivation, administrator promotion, global module activation or legacy-data ownership.

On 2026-10-07 the user explicitly approved both later module assignment/deactivation and household
deactivation/reactivation. The editor exposes these operations with a reason and explicit confirmation.
Empty module selections remain allowed. Deactivation changes only availability: memberships,
assignments and stored data remain intact. Reassignment/reactivation restores access only for current
active members and currently available modules, without installing or globally enabling software.
Missing installed modules are shown as selected, unavailable assignments; changing another checkbox
does not silently drop them. They must be explicitly removed before saving a valid module selection.
No household deletion or movement/deletion of domain data is implemented.

## Administration entry and authorization

`/admin` is a Core page, not a selectable module. An instance administrator can reach it from Home
or the household selection/no-household screen without joining or selecting a household. Regular
users have no link; direct UI entry returns 404 and direct API requests return 403 (401 without a
valid session). Listing metadata or opening an editor never grants access to domain data.

Each API uses `administrationApi` / `requireInstanceAdminApiSession`; mutations require configured
external Origin, the session's `X-Monura-CSRF`, and explicit JSON with an exact field allowlist.
Actor, issuer, role flags and local identity privileges are never accepted from browser JSON.
The Core service rechecks current active administrator authorization inside the shared administration
transaction; a cached browser/session role is not permission. Directory operations recheck after
network I/O as well. Operator bootstrap/recovery remains local-only; see
[instance administration](instance-administration.md).

| Endpoint | Contract |
| --- | --- |
| `GET /api/admin/households?first=0` | Core household metadata, installed module options, global availability flags, directory-configuration presence. 50 households per page. |
| `POST /api/admin/households` | `name`, explicit `moduleIds` (including `[]`), `reason`. Creates household, assignments and audit atomically. |
| `GET /api/admin/households/:householdId` | Household metadata, enabled assignment IDs, active membership references and administrative `revision`. No domain records. |
| `PATCH /api/admin/households/:householdId` | `name`, `revision`, `reason`; rename only. |
| `PUT /api/admin/households/:householdId/modules` | Explicit `moduleIds` (including `[]`), `revision`, `reason`; validate current inventory and update only this household's assignments with audit. |
| `PATCH /api/admin/households/:householdId/activation` | Explicit boolean `active`, `revision`, `reason`; change availability with audit, preserving assignments, memberships and data. |
| `GET /api/admin/directory/users?search=…&first=0` | Current read-only Keycloak search; 2–100-character query, 20 results per page, no local imports. |
| `POST /api/admin/users` | Strict profile, temporary password and reason; separate service client, audited intent/outcome, mandatory first-login password change and no implicit rights. See [account creation](user-administration.md). |
| `POST /api/admin/households/:householdId/memberships` | Exact Keycloak `subject`, `revision`, `reason`; fresh provider resolution followed by atomic local identity reference + grant + audit. |
| `DELETE /api/admin/households/:householdId/memberships/:identityId` | `revision`, `reason`; deactivate that membership only. No provider write and no directory dependency for revocation. |

All responses/errors are private/no-store. Missing targets return 404 after authorization;
validation is 400, stale administration forms are 409 and unavailable directory access is a sanitized
503. The UI preserves a failed draft and requires explicit reload/review after conflicts. It never
automatically retries a write with a fresh revision. Each operation captures its editor's target;
late responses or completion of an A write cannot replace a subsequently opened B editor.

The administrative revision is a SHA-256 fingerprint of current household metadata, module IDs,
membership/identity status and the household's audit-event count, read under the Core advisory lock.
It is not an authorization credential and is distinct from #57's browser-session context revision.
The audit count prevents A→B→A changes from accepting old forms. All application authorization writes
must continue using the shared lock and append-only audit contract. Out-of-band SQL/audit deletion
is not supported as an administration API.

User acceptance feedback on 2026-10-11 exposed an unclear disabled assignment button:
after selecting a directory user, the editor now displays the required change-reason
input directly beside the assignment action, with a visible explanation while empty.
Assignment still requires exact-subject review, confirmation, current revision and audit.
The administration header also exposes the shared appearance control; saved light/dark
preferences now apply to Core pages and survive a full reload.

The same feedback explicitly requested new accounts without opening Keycloak administration.
The global “Create user” form now implements this workflow through a separate optional service
credential. Household listing includes `userCreationConfigured`; no credential is returned.
Creation and provider errors use the external-write intent/outcome contract in
[account creation](user-administration.md), rather than claiming a distributed transaction.
The existing directory service remains read-only; account creation never assigns membership.

The installer currently bundles all four built-in modules: installation inventory therefore differs
from `MONURA_ENABLED_MODULES`. Creation validates the current installed inventory again within the
write transaction. Temporarily globally disabled installed modules remain selectable and are visibly
marked; selection does not lift their global block. Unknown/uninstalled choices cause a validation
error before any household is inserted. New module installations never imply new assignments.

Both new web mutations recheck current administrator rights, inventory where applicable and the
administrative revision under the shared Core lock. Effective activation changes record
`household.activation.changed` with the before/after flags; module edits use
`household.modules.changed` with the before/after selections. No-op changes do not add audit events.
An audit failure rolls back availability/assignments in the same transaction.

Already-authorized household transactions retain their share locks and complete in their original
context before deactivation commits. New work then fails authorization. Module removal does not
invalidate valid household membership: an empty effective manifest still opens Core Home. Household
deactivation removes it from the next session check and clears a selected inactive household with
a new session revision, without switching to another household. Reactivation restores its availability;
it does not silently restore the old browser selection. Background/domain work must use the same
context-bound access contract; production module conversion remains #59–#61.

## Keycloak read-only directory setup

No real service client or credential is created by this change. An authorized installation operator
must configure a separate confidential client in the **same configured realm**, with service accounts
enabled and browser/password grants disabled. Use its service-account credentials, never the public
`monura-web` browser client or a realm administrator's password. Grant only the realm-management
`view-users` read role (including its implied query permissions), not `manage-users`, `realm-admin`,
impersonation or write roles. On Keycloak 25, `canQuery()` accepts view permission and `canViewDefault()`
accepts `view-users`; see [the versioned permission implementation](https://github.com/keycloak/keycloak/blob/25.0.6/services/src/main/java/org/keycloak/services/resources/admin/permissions/UserPermissions.java).
The [Keycloak service-account guide](https://www.keycloak.org/docs/25.0.6/server_admin/#_service_accounts)
and [versioned REST reference](https://www.keycloak.org/docs-api/25.0.6/rest-api/index.html#_users)
describe the client-credentials and users endpoints. Verify least-privilege behavior against the
actual deployed Keycloak version during integrated acceptance; production and local image versions
currently differ.

Provide only to the Monura server process, via the private deployment environment:

- `MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID`
- `MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET`

Both are optional/empty by default. Root Compose, the production template and newly generated
installer Compose forward them; `.env.example` contains names with empty values only. The operator
must also add the mapping to an already-generated deployment Compose file when preparing its
eventual upgrade. Do not deploy this checkpoint for that purpose. No automatic Keycloak bootstrap,
realm import change, secret generation, committed secret, or modification of a running installation
was performed. Do not publish rendered Compose environments or provider responses containing secrets.

Requests use only the configured `MONURA_KEYCLOAK_INTERNAL_URL` and realm. Internal HTTP is acceptable
only on trusted isolated deployment infrastructure; public/provider traffic must be protected.
There is no browser-supplied host/realm and redirects are refused. Client-credentials tokens remain
short-lived server-local values, not in sessions, database rows, logs or browser payloads. Requests
have a five-second timeout and one-MiB response bound. No directory response is persistently cached.

The browser sees only exact subject, username, display name, email and enabled state. Extra provider
fields, attributes, roles, credentials and tokens are discarded. Search alone imports nothing.
Assignment resolves the exact subject again before saving; missing/disabled accounts or mismatched
IDs are rejected, never replaced by an account sharing a name/email. Existing inactive local identities
are not silently reactivated. Existing members are displayed by stable subject (and issuer) so access
can be revoked even if the provider is unavailable/deleted; no profile directory is copied into Core.

Keycloak and Monura do not share a distributed transaction. Provider lookup proves existence/enabled
state at that lookup, not an atomic guarantee against subsequent external deletion. Core authorization
is rechecked before commit; future login requires the authenticated exact issuer/subject. Recreating
a provider account with the same username does not inherit the old account's household memberships.
Independent Keycloak account disabling is not claimed to instantly revoke an already valid local
Monura session; explicit Monura membership/identity revocation remains the immediate Core control.

## Audit, verification and remaining work

Effective changes record actor ID, target household/identity IDs, action, timestamp and a short reason;
membership changes include before/after and self-assignment. Names/profiles and service credentials
are not duplicated into audit details. No-op assignments do not duplicate membership or audit records.
Any audit failure rolls back the whole transaction, including a newly imported identity. Core errors
return explicit status/messages; failed operations are not committed as successful audit events.

Tests: `household-administration-api.test.ts`, `keycloak-directory.test.ts`,
`household-administration-ui.test.tsx`, `household-access-ui.test.tsx`, and real PostgreSQL cases in
`postgres-core-administration.test.ts` (audit-failure rollback, concurrent stale editors and concurrent
pre-login A/B assignments). All fixtures/provider responses are synthetic. On 2026-09-30,
513 regular tests passed; all 53 opt-in PostgreSQL tests passed separately on a disposable
PostgreSQL 16 instance, which was subsequently removed. TypeScript, production build and both
CLI bundles passed. No real Keycloak browser test or user acceptance has occurred.

Final verification on 2026-10-07 used Node 24.21.0: TypeScript and all 526 regular tests passed;
all 58 opt-in PostgreSQL tests passed separately against a dedicated disposable PostgreSQL 16
container. The production build and both CLI bundles passed, as did `git diff --check`. New tests
cover both mutation endpoints, CSRF/Origin/admin checks, stale revisions after reverted changes,
empty/reassigned modules, session invalidation without fallback, explicit UI confirmations and
preserved failed drafts. Real PostgreSQL tests cover audit-failure rollback during deactivation,
reactivation and module reassignment, concurrent editors, data/grant preservation and deactivation
waiting for admitted writes. No real household database, Keycloak account or provider configuration
was changed. Real Keycloak/browser and human acceptance remain #64.

The original #58 handover preceded #59–#64. Those follow-up issues are now complete
and #55/#64 were accepted and merged; see [household acceptance](household-acceptance.md).
The existing dependency security findings documented for #57 are not remediated by this change;
no dependency versions were changed here.
