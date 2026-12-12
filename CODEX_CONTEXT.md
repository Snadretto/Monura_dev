# Monura project index

Start with [AGENTS.md](AGENTS.md) for the runtime, task-to-file map, commands and invariants.
This file remains a compatibility entry point for existing prompts; it no longer requires
loading the complete API, data model and every module's rules for an unrelated task.

## Current implementation

The root Next.js/TypeScript app uses PostgreSQL and Keycloak. The English UI contains
Pantry, Planning, Budget, Vehicles and Recipes. Android is a WebView client; `backend/` and
`frontend/` are retained legacy implementations.

Read the [household feature checkpoint](docs/feature-checkpoint.md) before continuing
household/module integration or deployment. All five modules and the shell use validated
household contexts, revision-bound clients and confirmed workspace switching. #63 adds
explicit legacy ownership, restricted-role provisioning, consistent backups and recoverable
operator upgrades. The household foundation was accepted and merged through #67; #55/#64
are closed. Recipe planning (#68, #70–#78) and 50 Swiss starter recipes (#82) are implemented
and user-accepted for PR review on 2026-10-25. See the
[recipe-planning handover](docs/planning-acceptance.md) for verification and upgrade details.
Production/device validation remains separate from that approval.

## Read the relevant contract

Recipes extraction has a [review/merge handover (#94)](docs/planning/recipes-module-review.md)
and [current operator guide](docs/planning/recipes-module-operator.md). Fresh owners
initialize Recipes v1 / Planning v7 independently. Existing Planning v6 requires
reviewed offline transfer; preparation stays blocked until complete, then explicit
`resume` verifies startup. PR #95 is merged; the user explicitly accepted the split
and authorized closure of #94 / Epic #86 on 2026-11-10. Shopping-list design concerns
are reserved for a separate future user issue/order; see the review record.

| Task | Documentation |
| --- | --- |
| Local setup, targeted tests, typecheck, PostgreSQL and CI | [Development](docs/development.md) |
| Session/login/household selection | [Authentication](docs/household-authentication.md) |
| Household DB/file authorization | [Access boundary](docs/household-access-boundary.md) |
| Core schemas and upgrade foundation | [Tenancy foundation](docs/household-tenancy-foundation.md) |
| Admin rights/operator bootstrap | [Instance administration](docs/instance-administration.md) |
| Household administration/directory | [Admin UI](docs/household-administration-ui.md) |
| Module route/table/migration ownership | [Backend boundaries](docs/module-backend-boundaries.md) |
| Approved Recipes extraction (#86), ownership handover and coordination protocol | [Plan](docs/planning/recipes-module-extraction-plan.md), [RM-01 contract](docs/planning/recipes-module-contract.md) |
| Recipes final review, operator upgrade/rollback and human acceptance (#94) | [Review handover](docs/planning/recipes-module-review.md), [Operator guide](docs/planning/recipes-module-operator.md) |
| Recipes integrated runtime, upgrade, independent lifecycle and technical recovery (#93) | [Runtime acceptance](docs/planning/recipes-module-acceptance.md) |
| Historical Recipes registration and Core v2 (#88) | [Registration checkpoint](docs/planning/recipes-module-registration.md) |
| Historical Recipes v1 / Planning v7 implementation/checksums (#89) | [Offline handover](docs/planning/recipes-module-handover.md) |
| Canonical Recipes APIs, legacy alias ownership and cancellable owning contexts (#90) | [Recipes API checkpoint](docs/planning/recipes-module-api.md) |
| Owning Recipes UI and draft lifetimes (#91) | [Recipes UI checkpoint](docs/planning/recipes-module-ui.md) |
| Core coordination, owner proofs and stock/procurement integrations (#92) | [Integration checkpoint](docs/planning/recipes-module-integrations.md) |
| Module shell and cross-module requests | [Frontend boundaries](docs/module-frontend-boundaries.md) |
| Design, editors and accessibility | [Workspace design](docs/workspace-design.md) |
| Detailed route, schema or input contract | [API](docs/reference/api.md), [data model](docs/reference/data-model.md), [validation](docs/reference/validation.md) |
| Budget calculations/recurrence/reserves | [Budget behavior](docs/reference/budget.md) |
| Recipe planning, stock allocation and shopping confirmation | [Planning contract](docs/planning/recipe-meal-planning-contract.md), [acceptance](docs/planning-acceptance.md) |
| Starter recipes and existing ingredient names | [Swiss catalog](docs/planning-swiss-starter-recipes.md), [Pantry links](docs/planning-pantry-stock.md) |
| Retained module UI details | [UI reference](docs/reference/ui.md) |
| Environment defaults/Keycloak/Docker | [Runtime configuration](docs/reference/runtime-configuration.md) |
| Application-wide observability inventory, measurement definitions and endpoint drift gate (#98) | [Architecture](docs/observability/README.md), [coverage](docs/observability/coverage.md), [measurement contract](docs/observability/measurement-contract.md) |
| Observability operating choices, proposed budgets and concrete approval handoffs (#99) | [Decision draft](docs/observability/decisions.md), [versioned register](docs/observability/decisions.json) |
| Installation, backups and recovery | [Installer guide](installation/README.md) |
| First-household upgrade, role provisioning, lifecycle and Portfolio handover | [Household operations](docs/household-operations.md) |
| Integrated PostgreSQL/Keycloak/browser acceptance and remaining release gates | [Household acceptance](docs/household-acceptance.md) |
| Native client | [Android guide](android-app/README.md) |

The detailed references were extracted from the previous project context. Read only
the affected sections; implementation and focused tests remain the source of truth.
