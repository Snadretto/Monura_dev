# Integrated household acceptance (#64)

Current Recipes extraction review is [#94](planning/recipes-module-review.md). The full runner now uses fresh app processes per browser project, retains the same DB/realm, and additionally restores both actual databases before new login. The dated #64 user approval below remains scoped to the original household foundation.

For the later recipe-planning release (#68/#78) and its 2026-10-25 user approval,
see [Planning acceptance and upgrade notes](planning-acceptance.md).

This is the acceptance record for #56–#63. Automated PostgreSQL/HTTP/browser
evidence and actual user acceptance are separate. On 2026-10-11 the user reported
that the implementation looked good and explicitly requested GitHub closure and a
pull request. This records user approval for merge review, not production deployment
authorization or an independently observed Android/HTTPS/operations walkthrough.

## User acceptance and merge handover (2026-10-11)

The user tested the local Docker installation, reported appearance, assignment and
account-creation issues, and accepted the implementation after those corrections.
Their final instruction was: “Es sieht alles soweit gut aus. Du kannst auf Github
entsprechend bemerken und den Issue schliessen. Zudem kannst du den Merge Request
starten.” #55/#64 are closed on that explicit user decision. The pull request is
for review; merging and production deployment are separate actions.

The accepted working tree adds persisted Core/admin appearance, a visible assignment
reason and direct account creation in Monura; see [account creation](user-administration.md).
Node 24 verification: TypeScript and 481 regular tests in 52 suites, 218 PostgreSQL
tests in 19 disposable suites including archive restore, all 48 isolated desktop/mobile
browser cases, production build with three CLIs, and installer Bash/ShellCheck passed.
Local Keycloak 25 account creation/search/duplicate checks also passed and the synthetic
account was removed. Local upgrade preserved existing row counts and six vehicle files;
consistent backups were verified before the changes.

No per-device/per-scenario user protocol was supplied. Actual Android WebView,
production HTTPS/proxy and the complete deployed backup/restore rehearsal are not
independently verified by this record. The individual unchecked items below preserve
those evidence limits; closure must not be interpreted as every item being executed.
The final pushed commit, remote CI result and PR are recorded in the GitHub handover.

## Browser fixture alignment for recipe planning (2026-10-22)

The shared-access Pantry browser scenario now uses the supported `kg → g` catalog
conversion. The previous `kg → bag` success expectation predates #71's exact-unit
contract. The scenario explicitly verifies that this incompatible change returns 400,
preserves the complete original definition, and that a successful conversion in A
leaves the equal-name definition in B at kg. The HTTP denial inventory also includes
all `/api/planning/` recipe, ingredient, meal and procurement routes alongside the
existing shopping routes.

With Node 24.14.0, `npm run check` passed TypeScript and all 685 regular tests in
63 files. The focused command below passed all three Chromium cases: desktop/mobile
Pantry shared access and the expanded Planning HTTP denial inventory.

```sh
npm run test:e2e -- --grep 'Pantry definitions|planning: every domain'
```

The complete local `npm run test:e2e` also passed all **48 browser/HTTP cases** with
the repaired fixtures (commit `71d1df1`), using isolated PostgreSQL 16 and Keycloak
26.6.3. Both desktop light and mobile dark scenarios passed; the runner removed its
test containers afterward. The subsequent audit-tooling patch and remote CI results
are recorded in the #78 handover. This correction
prepares that issue; the complete recipe-to-shopping walkthrough and human/device
acceptance remain separate. It changes test fixtures and coverage, with no domain
runtime or migration change.

## Reproduce the isolated browser checks

Use Node 24, Docker and locked dependencies. Install the browser once:

```sh
npm ci
npx playwright install chromium
npm run test:e2e
```

On a minimal Linux CI image use `npx playwright install --with-deps chromium`.
CI executes the same command after the regular tests, PostgreSQL tests and build.
For focused iteration, `npm run test:e2e -- --project=desktop-light --grep 'real tabs'`.

For the actual user walkthrough, `npm run acceptance:serve` creates the same disposable
workspace and leaves it running until Ctrl+C. It prints the loopback URL and the path
to its private `fixture.json`; use that file's `users.*.username/password` entries for
the synthetic logins. `both` has A/B/Empty, `a-only` and `b-only` have one household,
`outsider` none, `empty` a household without modules, and `admin` administration without
domain membership. No existing local account is needed. Ctrl+C removes this run's
containers; the manual result still needs to be recorded with the tested commit.

The runner creates its own PostgreSQL 16 and Keycloak 26.6.3 containers, bound only
to loopback ports, with a fresh realm, random synthetic identities/passwords, a
private temporary upload root and isolated database. It confirms the first household
through the real operator service and provisions the restricted runtime role before
starting Next. No auth/session mocking, realm-wide enrolment or privileged domain
fallback is used. A-only, B-only, A+B, zero-membership, zero-module and admin-without-
membership identities are distinct. A/B deliberately allow equal object names.

The runner removes the database/identity-provider containers and their anonymous
volumes on success, failure and normal interruption. Container cleanup verifies the
run's ownership label. Existing application containers/databases are never selected.
Hard termination or host failure can require manual cleanup of containers labelled
`monura.acceptance.run`; inspect the run ID before removing anything.

Private synthetic fixtures, Next logs, JSON results, failure traces and screenshots
are written below ignored `data/household-e2e-*`. Traces/logs may contain **synthetic**
session values, auth codes or passwords. Do not publish or commit this directory.
The runner uses the repository's Next dev build directory; do not run it concurrently
with another host Next dev/build process in this checkout.

## Coverage and interpretation

| Contract | Integrated evidence |
| --- | --- |
| Verified login and selection | Real Keycloak OIDC/PKCE browser flow; 0/1/multiple memberships, direct link, reload, new login with existing SSO and logout. No previous-household fallback. |
| Core/admin versus domain access | Admin without memberships can read the real directory and create an empty household; cannot select A or access its domain data. Invalid module selection is rejected. |
| Every domain route's access boundary | Discover supported HTTP methods from all 59 owned route files: Pantry 17, Planning 9, Budget 42, Vehicles 53. Each of the 121 methods is requested anonymously and with an authenticated zero-module household plus forged household header. Expected 401/404 and private errors. This is denial coverage, not positive CRUD coverage of every route. |
| Shared household data and foreign writes | Real HTTP create/list/update/delete for Pantry definitions/zones, Planning lists, Budget categories and Vehicles; same-name A/B objects, a second member of A, foreign mutations denied and B unchanged. Vehicle multipart uploads/private downloads, mixed document IDs and OCR confirmation additionally run over HTTP. PostgreSQL owner suites cover all owned tables, nested relations and module service families. |
| Mutation integrity | Missing/forged CSRF, foreign Origin, stale revision and unexpected ownership fields fail. A pending save disables the selector; the completed record stays in A. PostgreSQL tests additionally exercise admission/switch and revocation ordering with locks. |
| Browser lifetime | Desktop light and mobile dark Chromium projects; actual native selector, keyboard, draft confirmation, real second tab, delayed response and missed-notification focus revalidation. Old drafts cannot populate B. |
| Current authorization | Live module reassignment, membership revocation and household deactivation against an existing browser session; reactivation does not silently reselect a household. |
| Database/files/operations | Full real PostgreSQL suite: all four module migrations/RLS/composite keys, equal names, concurrent writes, pool reuse, provider/file lifetimes, disabled legacy ownership, interrupted backfill and real archive restore. See the owning suites and [operations contract](household-operations.md). |

The browser runner uses a **development HTTP loopback** application/provider. It does
not establish production TLS/proxy/cookie acceptance, real Android WebView behavior,
browser-engine parity or a human usability review. Mobile Chromium emulation is not
an Android device. Browser controls are exercised by automation; that is not user
acceptance. Cryptographic invalid-token, expiry/refresh, callback replay and session
race cases additionally remain covered by the focused OIDC/session tests; do not
describe browser-cookie removal as a real server-side timeout test.

## Automated verification record (2026-10-10/11)

Node 24.21.0, Playwright 1.64.0/Chromium and disposable PostgreSQL 16/Keycloak 26.6.3:

| Check | Result |
| --- | --- |
| `npm run check` | TypeScript and 462 tests in 50 regular suites passed. |
| `npm run test:postgres` | All 215 tests in 19 suites passed, including the real archive round-trip. Temporary schemas/roles and public fixture tables were absent after cleanup. |
| `npm run test:e2e` | All 46 browser/HTTP cases passed: 21 scenarios on each viewport and four complete module method inventories. |
| Appearance follow-up | Both native keyboard/theme cases passed after adding settled-color assertions and transition-free screenshots. These overlap the 46 cases. |
| `npm run acceptance:serve` | Disposable workspace became ready; Ctrl+C exited with 130 and removed its containers/server. Cleanup was verified independently. |
| `npm run build` | Production application and all three operator CLI bundles built successfully. |
| `npm run check:installer` | Bash syntax and ShellCheck 0.11.0 passed. |
| Production Compose | All 15 nonempty module selections × both proxy modes validated (30 configurations); no deployment. |

The application fix and acceptance tooling are committed separately from any push.
CI includes the browser runner; the first remote execution of this addition follows
its authorized push. These local results do not claim that new remote CI has run.

## Findings and release gates

- The initial real-browser run found an early-click problem in the server-rendered
  household selection: choices were enabled before React attached the selection
  handler. They now remain disabled until client initialization. A server-render/UI
  regression test covers readiness; the real browser must successfully select before
  continuing each multi-household scenario.
- The new interactive runner also received interruption hardening: repeated terminal/
  npm signals no longer terminate asynchronous cleanup before its owned resources are
  removed. This changes acceptance tooling, not application authorization.
- Dependency audit is a separate release gate. The 2026-10-10
  `npm audit --omit=dev --json` reported five affected production packages (one critical,
  four high): Next.js, nanoid, PostCSS, sharp and source-map-js. The complete audit also
  reports development-tool dependencies, including critical Vitest/tinypool findings.
  These are registry audit findings, not a demonstrated tenant-boundary exploit.
  The subsequent #65 remediation updates Next 15 and the affected libraries, migrates
  Vitest to corrected version 4.1.11, and removes tinypool/vite-node. Both audits report
  zero findings on the recorded 2026-10-11 local verification. See
  [dependency security](dependency-security.md) for versions, exposure limits and
  verification; repeat the audits on the actual release commit. CI now fails on findings
  of any severity. This clears the recorded dependency findings, not the remaining
  integrated acceptance or a future changed registry result.
- The user has approved the tested implementation for merge review. Individual
  Android/HTTPS/operational evidence remains limited as stated above. The isolated
  automated runner uses no production data or existing installation.

## Manual evidence checklist

Record tester, date, tested commit, environment/device, steps and observed result for
each item. Use only an explicitly prepared disposable acceptance installation and
synthetic accounts/documents. Do not assign a real existing installation by inference.
This detailed checklist is retained for production/device validation; the general
user acceptance and explicit closure decision are recorded above.

- [ ] Real user checks Login 0/1/multiple, equal-name household isolation, admin-only
  access, differing module menus and zero-module Home.
- [ ] Desktop/mobile keyboard and Android WebView A→B→A, focus, loading, Light/Dark,
  accessible editors and leave-page dialogs.
- [ ] Two actual tabs with open forms/saves, slow downloads, Back/Reload, session expiry,
  membership loss and household deactivation; stale work cannot save in another household.
- [ ] Production-like HTTPS/proxy and live Keycloak login/logout/refresh with the intended
  browser clients, without changing production security requirements.
- [ ] Fresh installation and legacy upgrade including disabled modules, documents and
  repeated start, then full application/Keycloak/document backup and restore rehearsal.
- [ ] Record any additional physical-device, production-proxy or operational walkthrough
  against its exact environment and revision. #55/#64 user approval and closure are already
  recorded above; fresh dependency audits remain required for each release.

Automated results and commit references are recorded in the issue handover. Never
check the human items based solely on Playwright or unit/PostgreSQL results.
