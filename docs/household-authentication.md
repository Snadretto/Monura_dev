# Household authentication and session contract (#57)

Status: 2026-09-29. Implements verified OIDC identity, login/selection, session revisions and the
authenticated handoff to #56's database boundary. **This branch is not a deployable multi-household
release.** Its home page deliberately renders a Core-only selection/status screen, and the old
globally querying module routes are denied. The [Pantry/Planning conversion](pantry-planning-households.md) now adds explicit ownership migrations.
Reconnect the module shell only after #59–#62, operator rollout #63 and integrated acceptance #64.
**Noch nicht durch einen Benutzer getestet.**

## Authentication, not JWT decoding

`lib/server/oidc.ts` verifies ID tokens with `jose` against the configured Keycloak realm's JWKS
endpoint. It accepts RS256 only, checks the exact public issuer and client audience, required
expiry/issued-at/subject claims, authorized party, and login nonce. A supplied access-token hash is
checked too. JWKS/token requests use configured internal endpoints, never token-supplied URLs;
internal endpoints must be trusted deployment infrastructure. Provider errors and raw tokens are
not embedded in browser redirects. See the [OIDC validation rules](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation)
and [`jose` verification API](https://github.com/panva/jose/blob/main/docs/jwt/verify/functions/jwtVerify.md).

Login uses PKCE, an expiring single-use state and a nonce. The state is also bound to the initiating
browser by the HttpOnly, SameSite=Lax `monura_login_state` cookie scoped to `/auth`. A callback without
the matching cookie is denied before code exchange. Login redirects reject protocol-relative URLs,
backslash/control-character normalization and authentication-route loops.

Only after successful verification does the callback call `createSession`. This server-only function
requires the authenticated `(issuer, subject)` pair; it must never accept identity claims from a
request body. Core creates an ordinary local identity reference if necessary, preserving an existing
record's active/admin flags. It never grants membership, promotes an admin or reactivates an inactive
identity. Names/email are display fields and cannot inherit another account's access.

Refresh requests are single-flight per session. A returned ID token is verified again against the
original identity and, if supplied, original nonce. The provider may omit a refresh ID token; the
existing authenticated identity is retained in that case, not reconstructed from an access token.
Refresh updates the latest session, preserving its selection/revision. Logout invalidates local state
immediately without waiting for provider/database I/O; a late refresh cannot recreate that session.

## Login and selection

Active memberships and active households are resolved from Core, not from profile or realm roles.

| State at a new login | Result |
| --- | --- |
| No active household | `/households`: “No household assigned”, administrator guidance and sign out; no domain requests. |
| Exactly one | Select that household and honor the sanitized internal destination. |
| Multiple | `/households`: explicit choice, including on every new login; no last-used/first-household fallback. |

A reload in the same valid session keeps its confirmed selection. Membership/household revocation
clears an invalid selection and rotates its revision; it does **not** silently select the remaining
household. A deactivated identity invalidates the session. Re-enablement requires the existing explicit
administrative service, not a login side effect.

The selection page shows only the user's own active households, even for an instance admin. The
admin/domain separation confirmed in #56 remains unchanged. `requireInstanceAdminApiSession` needs
no selected household; the [#58 administration checkpoint](household-administration-ui.md) now builds
guarded household/directory routes on it plus #56's transactional services.
It is not an operator-recovery endpoint or a replacement for transactional mutation authorization.

## HTTP/client contract

Successful Core responses and authentication/route errors are private/no-store.

| Entry | Contract |
| --- | --- |
| `GET /api/session`, `GET /api/households` | Current profile, own active household summaries, selected summary/null, `contextRevision`, session CSRF token and current admin flag. No OIDC tokens, subject, session cookie value or foreign directory. Requires authentication, not selection. |
| `POST /api/households/select` | JSON containing only `householdId`. Requires current `X-Monura-Context`, `X-Monura-CSRF` and the configured external `Origin`. Membership/status are checked again. |
| `GET /api/modules` | Current selected household's policy manifest; requires matching `X-Monura-Context`. Installed ∩ globally enabled ∩ assigned, never a global fallback. This configuration projection does not bypass the rollout block below. |
| `withHouseholdApiTransaction` | Authenticated, revision-bound entry for converted domain APIs. Unsafe methods also require CSRF/Origin. All domain work runs inside its context callback. |

Origin is compared with the configured external redirect origin, not untrusted Host/Forwarded headers.
Cross-site fetch metadata and wrong/missing CSRF tokens are rejected. UUIDs in body/URL or a forged
household header never establish membership. Errors: missing/expired login 401, CSRF/admin denial 403,
unavailable household/module 404 without identifying it, and missing/stale context 409. Unsupported
selection content/extra fields return 400. A 409 must prompt reload/reselection, never an automatic
retry with a new revision.

`createHouseholdApiClient` captures revision/CSRF values when the page/module is mounted. It has no
mutable global “current household”; old forms continue to submit their original revision. It only
accepts local API URLs, disallows redirects and preserves the 401 login behavior. #59–#62 must use it
when reconnecting module clients. #62 still owns navigation dropdowns, cross-tab notifications,
discarding old responses and drafts, and unmount/remount behavior. The current selection performs a
full navigation and loads no module data.

## Concurrent operations and authorization points

`captureHouseholdSession` reads live server-owned state synchronously and returns an immutable copy
of identity, household and revision. It is called after authentication/refresh, immediately before
entering `withHouseholdTransaction`. Never save it in a module singleton, recreate it from JSON, or
use a preliminary guard followed by global SQL/file access.

| Ordering | Result |
| --- | --- |
| Request admitted for A, then session switches to B | Captured request remains A. It must still pass current Core membership/module checks under database locks; it never becomes a B request. |
| Switch commits to session first, then an old A form is submitted | Its old revision is rejected with 409 before domain work. |
| Two selections submit the same revision | Compare-and-swap has no intervening await; one effective change wins, the other conflicts. |
| Authorized database write, then membership revocation | #56 share locks allow that write to finish in its original household; revocation waits, then later requests fail. |
| Logout/expiry before admission | No snapshot can be issued. An already admitted transaction is not silently retargeted or rolled back by a browser logout. |

Current identity/membership/status are queried on protected requests. The database transaction
rechecks authorization and assignment under its own share locks; no cached session role, manifest
read or previously successful selection substitutes for that check. Global module availability is
recomputed; normal environment changes retain the restart/configuration lifecycle.

## Process lifetime and rollout boundary

Sessions, pending login states and single-flight refreshes are process-local maps, not durable or
distributed sessions. Production restart loses them; old cookies receive 401 and must log in again.
Development hot-reload retains versioned state in `globalThis`; incompatible older state is ignored.
Do not horizontally scale this session implementation or claim a shared session store.

Pantry/Planning and [Budget](budget-households.md) now use household transactions.
Vehicles services still use global schemas. Therefore `requireModuleApiSession`, used by their
old HTTP routes, authenticates/checks context but always denies the unconverted route before loading
its backend. Merely adding a household filter or removing that final denial is not a conversion.
Replace each route **and** service/file access with `withHouseholdApiTransaction` and the #56 RLS/context
contract in #59–#61. `app/page.tsx` does not mount `MonuraApp`; saved hashes and `/budget` cannot bypass
selection. No environment flag enables this partially isolated implementation.

No real account, household, operator role or legacy ownership was assigned for these tests. No schema
migration was changed. Deployment to existing installations must wait for the explicit ownership
migration and operational work in #63; do not replace the working installation with this checkpoint.

## Verification and next work

- `tests/oidc-household-login.test.ts`: locally generated signatures, invalid tokens/claims, browser
  binding, actual callback, replay/expiry, 0/1/multiple households and safe redirects. No live provider.
- `tests/household-sessions.test.ts`: current access, identity stability, foreign selections, CSRF,
  revisions, concurrent selections, revocation, admin separation, refresh/logout and module gating.
- `tests/auth-development-state.test.ts`: development reload and fresh production-store restart.
- `tests/household-access-ui.test.tsx`, `tests/api-client.test.ts`: empty/selection UI, no domain prefetch,
  fixed rendered revision, stale-selection feedback and no automatic write retry.
- `tests/postgres-household-context.test.ts`: the real HTTP/session wrapper plus RLS and transaction
  callbacks; switch during an admitted write, membership revocation, forged household headers and
  assignment changes. Uses synthetic domain fixtures, not converted production module schemas.

Final verification on 2026-09-29: 475 regular tests passed; the 49 opt-in PostgreSQL tests were
executed separately and all passed. TypeScript checking and the production build (including both
operator CLI bundles) passed. The initial full run encountered sandbox `spawnSync bash EPERM` in
installer fixtures; rerun with subprocess permission was successful. PostgreSQL verification uses
a separate temporary database, never the running app.
These checks do not constitute a real-Keycloak browser or human acceptance; integrated acceptance
remains #64 and #55 remains open. #58's admin UI/directory checkpoint is implemented; household
activation and later module editing were approved and implemented on 2026-10-07. The user confirmed empty-module
creation: members can log in to Home and see an empty-module hint, without loading any domain data.

The final `npm audit` on 2026-09-29 reported **10 existing affected packages** (4 moderate, 5 high,
1 critical), including Next.js; `jose` was not in the report. Package/lock changes here add only
`jose`; they do not upgrade Next, Vitest or their transitive dependencies. This checkpoint must not
be described as audit-clean. Dependency remediation is separate work required before release.
