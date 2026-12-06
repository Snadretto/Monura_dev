# Monura implementation and release checkpoint

## External search implementation (#80, 2026-12-06)

[Betty Bossi search](planning/recipe-source-search.md) now has an optional Recipes-owned
implementation through the official Brave Search API. Search results appear in
Monura, remain transient and hand selected links to the existing explicit URL
preview/review workflow. Migusto and other recipe sources are deferred to #117.
Search is disabled by default; operator account/key/terms configuration, a live
provider check and human acceptance remain pending. No deployment, provider account,
paid purchase or change to the historical acceptance records below is implied.

The user separately requested a local test update on 2026-12-06. Runtime commit
`aa5edee` is now deployed at `http://localhost:8000`; owning verification, real
member/admin APIs and desktop/mobile search UI checks passed, with existing data,
migration history and uploads preserved. No Brave API key is configured, so search
stays disabled pending operator activation. See the [local deployment record](planning/recipe-source-search.md#separately-requested-local-test-deployment-2026-12-06).

## Current status (2026-11-09)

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
cooking, and #82 retaining its culinary review. Human acceptance of the new split
is still pending; Epic #86 and #94 remain open. No repository-only
work changes the user's local Docker application, merges or deploys a release.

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
