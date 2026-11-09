# Monura implementation and release checkpoint

## Current status (2026-11-09)

Epic #68/#70–#78 is merged through PR #83; the separate Vehicles #47 work is merged
through PR #84. The [reviewed recipe URL import (#79)](planning-recipe-url-import.md)
was accepted, merged through PR #85 and verified on the separately requested local
Docker update. External search
and confirmed stock movements remain separate #80/#81 work. #82's functional delivery
is accepted; its all-recipe culinary content review remains separate.

The user approved [Recipes extraction Epic #86](planning/recipes-module-extraction-plan.md),
including the weekly meal plan. Work begins with #87's
[ownership/integration contract and isolated PostgreSQL model](planning/recipes-module-contract.md).
[#88 registers Recipes](planning/recipes-module-registration.md) as a fifth configurable
module with Core v2, explicit household assignment and installer support. Its
code-controlled rollout gate keeps it unavailable; four modules remain operational.
[#89 implements staged offline ownership handover](planning/recipes-module-handover.md)
with Recipes v1 / Planning v7, exact data preservation, durable recovery and independent
lifecycle. It is explicit maintenance: normal runtime remains Planning v6 before
preparation and fails closed afterwards until #90–#93 deliver the integrated services,
UI and coordination. [#90 adds owning Recipes APIs and exact legacy aliases](planning/recipes-module-api.md),
including Recipes-only read/write admission, session revalidation and cancellation.
The production gate is unchanged; old recipe URLs now require Recipes even before
handover. [#91 supplies the owning Recipe book / Week plan UI](planning/recipes-module-ui.md),
using canonical Recipes requests only. Planning now mounts shopping lists and direct Pantry
guidance. [#92 connects stock/runs/shopping review](planning/recipes-module-integrations.md)
through the Core mutex coordinator, immutable owner proofs and separate restricted
owner transactions, with atomic final Planning confirmation. The staged UI browser
harness uses synthetic APIs/test-only readiness; #93 still verifies integrated
startup/installer release and the complete matrix. This branch
is still gated and is not an integrated release. #94 records final documentation/human acceptance. The existing local Docker release remains unchanged
during repository-only extraction work.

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
