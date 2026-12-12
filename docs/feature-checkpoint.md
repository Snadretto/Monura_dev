# Monura implementation and release checkpoint

## Observability operating decision draft (#99, 2026-12-13)

The [decision package](observability/decisions.md) and [versioned register](observability/decisions.json)
prepare all ten operator/product topics with alternatives, rationale, candidate
budgets and exact implementation/activation blockers. It is stacked on #98 / draft
PR #120, which remains unmerged. User selections are pending; no candidate value
is runtime configuration, measured capacity or deployment approval. Concrete host,
recipients, paid resources, high-load budgets and activation are handed to #110,
#111 and #116 before they can take effect. #99 stays open until basic choices or
explicit bounded delegation are recorded; other unrelated preparations can continue.

## Application-wide observability inventory (#98, 2026-12-12)

The [architecture and measurement contract](observability/README.md) cover Core,
all five modules, explicit HTTP exports/compatibility aliases, browser/WebView,
lazy writes, external transports, both databases, uploads, host/container/proxy
boundaries and installer/operator/CI tooling. The [versioned matrix](observability/coverage.md)
links planned signals/dashboards and existing contract evidence without claiming
installed telemetry. `npm run check:observability` gates endpoint/method/alias,
page/operational-entry and owner/evidence/signal drift in the regular CI check.
Metrics distinguish direct, sampled and derived measurements; privacy, bounded
labels, trace correlation and uncertain CPU/RAM/storage attribution are explicit.
#99 remains the operator-decision package; #100's SQL readiness/diagnostic/regression
work is separate from #118's existing TCP probe fix. No runtime instrumentation,
database changes, collector, benchmark, deployment or new user acceptance is implied.

## Confirmed physical stock bookings (#81, 2026-12-07)

The [stock-booking contract](planning/stock-booking-contract.md) implements explicit
purchase put-away (Planning + Pantry), cooking consumption (Recipes + Pantry) and
Pantry-only history/corrections/reversals. Source-owner proofs are authorized under
the household lease; only Pantry writes physical stock and immutable receipts in
one transaction. Stable operation IDs and source reservations prevent duplicate
posting. Actual amounts/lots and omission reasons require explicit review.
Pantry v5 appends empty history tables; existing inventory is preserved. This
checkpoint does not deploy to the local or productive instance or imply acceptance.

Feature commit `3c911e5` is published in [PR #119](https://github.com/Snadretto/Monura_dev/pull/119).
Its prerequisite #118 is merged. Local verification: TypeScript and 906 regular tests; 501 PostgreSQL
tests plus both separately executed real-archive round-trips; 18 desktop/mobile
component-browser cases; production build/operator CLIs and installer checks.
The [evidence and pending human walkthrough](planning/stock-booking-contract.md#verification-and-release)
distinguish these checks from a fresh full Keycloak/browser recovery release run.
Following the user's separate deployment request, the local Docker instance now
runs runtime commit `01a8d4a` at `http://localhost:8000` with Pantry v5. Both databases,
uploads and private configuration were backed up before the upgrade. All existing
domain rows, uploads, historical migrations and the original recovery database are
preserved. Real member/admin login, protected booking APIs and desktop/mobile
booking dialogs were checked without posting any stock movement. The private local
update journal is complete; this technical smoke does not imply human acceptance.
On 2026-12-12 the user explicitly requested merging #119 after #118. The PR now
targets `main` and integrates #118's security/CI corrections and #96's accepted
Recipes closeout. This is explicit merge authorization, without inventing an
itemized human test report; the retained walkthrough remains useful for later
verification. #81 is linked for closure on merge. This repository merge does not
upgrade the local runtime or authorize a production deployment.

## Public recipe search deferred (#80, 2026-12-06)

The user withdrew public recipe search from the current release and deferred any
future implementation to a separate later decision. The search UI, endpoint,
provider adapter, assets and configuration have been removed completely. Existing
reviewed single-URL import (#79), recipe books and week plans remain available.
#80 is a deferred standalone backlog item and no longer a completion requirement
of Epic #69; #81's confirmed stock movements remain in that epic. Additional
sources stay in independent #117 and require a new scope/access/cost decision.

The independent Next.js **15.5.29** security patch and root-only Vitest discovery
fix are retained. This withdrawal does not grant new human acceptance or change
the historical ownership/release records below. The separately authorized local
Docker instance now runs clean runtime commit `d8e4722`: public search is absent
(HTTP 404), while existing member/admin APIs and desktop/mobile URL-import drafts
were verified. Both DBs, uploads and private configuration were backed up; existing
table fingerprints, migration/ownership history and upload files are preserved.
Historical preview evidence remains only in private recovery copies.

Removal checks: TypeScript and 898 regular tests, seven disposable-PostgreSQL URL
import tests, 14 component-browser checks, production app/operator builds and
installer syntax/ShellCheck passed. Production/full audits reported zero findings.

## Current status (2026-11-10)

Epic #68/#70–#78 is merged through PR #83; the separate Vehicles #47 work is merged
through PR #84. The [reviewed recipe URL import (#79)](planning-recipe-url-import.md)
was accepted, merged through PR #85 and verified on the separately requested local
Docker update. External search
and confirmed stock movements remain separate #80/#81 work. #82's functional delivery
is accepted; its all-recipe culinary content review remains separate.

The user approved [Recipes extraction Epic #86](planning/recipes-module-extraction-plan.md),
including the weekly meal plan. #87–#92 provide the contract, registration, explicit
owning handover, APIs, Recipe book / Week plan and authorized stock/procurement
integrations. [#93 integrates and verifies the runtime](planning/recipes-module-acceptance.md):
Recipes is available only under explicit global/household selection and membership.
Fresh schemas use Recipes v1 and Planning v7; existing Planning recipe data still
requires reviewed offline transfer. Incomplete preparation stays durably blocked.
The separate installer `recipes-handover.sh resume` verifies before restarting and
preserves backups, configuration and immutable Core history. Both independent
lifecycle orders, real module matrix, database/role/HTTP boundaries and real
Keycloak/Chromium recovery are part of the technical evidence. #94 provides the [review handover](planning/recipes-module-review.md) and current
[operator upgrade/rollback guide](planning/recipes-module-operator.md), with follow-up
#80 owned by Recipes, #81 split into Planning/Pantry put-away and Recipes/Pantry
cooking, and #82 retaining its culinary review. Implementation PR #95 is merged at
`061c5bb`. The user separately requested the local Docker update on 2026-11-09;
the deployed `f5b73e9` tree matches that merge. Full backup, canonical ownership
transfer, data comparisons, schema/role checks and subsequent real login/API/browser
checks are recorded in the review handover; private recovery evidence stays local.

On 2026-11-10 the user confirmed their functional tests were satisfactory and
explicitly authorized closing #94 and Epic #86. Shopping-list design was reported
as impractical and explicitly excluded from this scope; the user will provide a
separate issue/order. This documentation closeout records that boundary. The
[main CI run](https://github.com/Snadretto/Monura_dev/actions/runs/42675809092)
passed on `061c5bb`. Physical-device evidence, #82's culinary review and any wider
production rollout remain separate from this functional acceptance.

## Recipe-planning acceptance record (2026-10-25)

All four domain modules use authenticated household contexts and the connected
workspace. The household foundation was accepted and merged through PR #67;
#55–#65 are closed. Recipe planning (#68, #70–#78) and the 50 Swiss starter recipes
(#82) are implemented and locally available. The user explicitly accepted the
functions they tested and requested a PR on 2026-10-25. See
[the Planning acceptance and upgrade handover](planning-acceptance.md) for the
exact PR scope, technical evidence and separate production/device limits.
URL import/search and confirmed stock receipt/consumption remain in #69/#79–#81.

## Household foundation record (2026-10-11)

This describes the `feat/55-household-tenancy` implementation accepted by the user for
merge review on 2026-10-11. Update this page when an issue changes the connected entry flow.
Production deployment remains a separate operation; see the acceptance evidence limits.

- #56: Core household/schema foundation, authenticated transaction boundary, explicit
  administration and audited operator bootstrap/recovery are implemented.
- #57: Verified OIDC login, current membership checks, 0/1/multiple-household selection,
  session revision, CSRF protection and Core-only entry are connected.
- #58: Protected household administration, read-only directory search, create/rename,
  explicit membership assignment/revocation and zero-module household Home are implemented.
  Household deactivation/reactivation and later module editing were explicitly approved on
  2026-10-07 and are implemented with audit, revision checks and data preservation.
- #59: Pantry/Planning services and all owning routes are context-bound, with household
  ownership, forced RLS, composite references and explicit legacy backfill migrations.
  Their retained components accept a shared household API client; see
  [the conversion contract](pantry-planning-households.md).
- #60: Budget services and all owning routes are household-bound, with v5 ownership,
  forced RLS, composite references, household-scoped recurrence/periods and private
  exports. Financial regression tests now use PostgreSQL; see
  [Budget households](budget-households.md).
- #61: Vehicles services, all owning routes, private files and OCR are household-bound,
  with v10 ownership, forced RLS, composite references and lossless legacy file assignment;
  see [Vehicles households](vehicles-households.md).
- #62: The household-bound module shell, named household selector, confirmed draft disposal,
  cancelled request lifetimes and cross-tab invalidation are connected. See
  [Household navigation and switching](household-navigation.md).
- #63: Reviewed first-household plan/apply, disabled-data ownership preflight, restricted
  role provisioning, consistent backups and recoverable lifecycle operations are implemented.
  See [Household operations](household-operations.md).
- #64 adds a reproducible isolated Keycloak/PostgreSQL browser and HTTP acceptance
  runner, integrated evidence and an early-click selection fix. The user accepted
  the local implementation and explicitly requested issue closure and a pull request.
  See [integrated acceptance](household-acceptance.md) for the separate automated,
  user and still-unverified device/production evidence.
- #65 corrects the recorded npm dependency findings and adds production/full-audit CI
  gates. See [dependency security](dependency-security.md) for versions and verification.
  Audits must be repeated on the actual release commit.
- Local feedback on 2026-10-11: saved appearance now survives reload on Core/admin pages;
  household assignment explains its required reason. New login accounts can be created
  directly in Monura administration through a separate optional server credential,
  with mandatory password change and no implicit rights. See
  [account creation](user-administration.md). The user subsequently approved merge review.

`app/page.tsx` mounts `HouseholdWorkspace` for the selected household. The controller
revalidates the session and its revision-bound manifest before mounting `MonuraApp`;
selection/zero-membership screens remain Core-only.
The retired preliminary module guard remains fail-closed.
All domain routes use `withHouseholdApiTransaction` and require migrated schemas and
an explicitly provisioned restricted database role; no privileged fallback exists.
The retained module UIs/services are conversion inputs, not dead code. A household may
have no modules and its members see the corresponding Home hint.

Module clients are captured per mounted household revision. Switching discards the old
workspace; failed metadata refresh never falls back to a stale/global manifest.
Automated checks do not establish user acceptance. The user's separate positive
acceptance and explicit closure decision for #64/#55 are documented in the acceptance
record. This does not authorize production deployment or claim unrecorded device tests.

Read the relevant contract:

- [Authentication/session handoff](household-authentication.md)
- [Household transaction and access boundary](household-access-boundary.md)
- [Foundation and upgrade constraints](household-tenancy-foundation.md)
- [Instance administration/operator recovery](instance-administration.md)
- [Household admin UI and remaining decisions](household-administration-ui.md)
- [Upgrade and operational ownership](household-operations.md)
