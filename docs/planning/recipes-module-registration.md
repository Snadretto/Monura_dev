# Recipes registration and guarded rollout (#88)

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Historical registration checkpoint. [#89's staged handover](recipes-module-handover.md)
now adds real owning migrations and an offline lifecycle operator; the empty registries
below describe #88. The runtime gate and unchanged legacy defaults still apply.

Recipes is the fifth **registered** module. It is independently configurable in
`MONURA_ENABLED_MODULES`, the installer and household administration. Its runtime
rollout remains blocked while #89–#93 implement the data handover, owning services,
UI and integrations. Existing recipe/meal/import functionality remains Planning-owned.

## Configuration, assignment and availability

The canonical catalog order is `pantry,planning,budget,vehicles,recipes`. Recipes
has its own label, `/#recipes` metadata and namespaced recipe/meal/import/catalog
capabilities. Explicit `recipes` or `planning,recipes` configurations are valid.

- A missing deployment setting still means `pantry,planning,budget`.
- Fresh interactive installation still defaults to the four established modules;
  Recipes requires explicit selection. Updating a saved selection never adds it.
- Household creation/module editing accepts Recipes independently and audits the
  explicit choice. No household membership or domain grant is inferred.
- Admin inventory adds the backward-compatible `runtimeReady` field. Recipes is
  marked **not available yet**, including when globally configured and assigned.
- The effective household manifest additionally requires runtime readiness. A
  Recipes-only assignment currently produces Core/Home with no domain capabilities.

`MODULE_ROLLOUT_BLOCKED_IDS` in the shared catalog is the single application gate.
It is code-controlled, frozen and has no environment override. Configuration,
membership, administrator privilege or client-supplied manifests cannot lift it.
Gate removal belongs to the integrated extraction release, not configuration.

## Boundaries

`GET /api/recipes` reserves the owning API entry. It authenticates first (401),
then returns private 404 for the blocked module before a household executor or
Recipes backend is acquired. It returns no placeholder recipe data. #90 will
implement the canonical API after the handover.

`loadRecipesBackend()` has the same pre-import availability guard as other loaders.
The Recipes entry currently exports no domain fallback. Direct household contexts
and direct Recipes schema initialization also reject before database access.
Navigation, hash normalization and the module host independently exclude the blocked
entry, including a forged client manifest. No new recipe UI requests are issued.

Recipes migration/table registries are explicitly empty at this checkpoint. No
Recipes migration ledger entries, domain tables, seed data or copied Planning rows
are created. These empty registries do not authorize purge: Recipes data plan/apply
rejects before database/file access, regardless of its configured state.

## Core v2 and role verification

New migration `core@2 / register-recipes-household-module` widens the household module
CHECK to the five registered IDs. Core v1's payload, name, checksum and applied row
stay unchanged. The v2 payload checksum is
`a80b263bb47b6dee233061d3f1c0ff448ff83197ac8592383263d9ded7e2a396`.

The new verifier retains every Core-v1 column/default/PK/FK/index contract and checks
all six historical Core CHECK predicates, with only the module set intentionally
widened. Missing, unvalidated or changed checks still fail closed. Existing identities,
households, memberships, assignments, audit data and their timestamps are preserved;
the migration itself creates no Recipes assignment.

Restricted-role provisioning omits empty domain GRANT lists while still verifying
the role and complete available database boundary. Even a Recipes-only installation
must reject Core-table grants, schema CREATE privilege or an unsafe/inherited role.

As with any forward migration, an older Core-v1-only program will reject a database
already at v2. Use the normal consistent backup/update/restore workflow; do not
delete a ledger entry to make an older image start. #88 does not deploy to the local
instance or perform the Recipes ownership transfer.

## Installer and maintenance reporting

The installer accepts all 31 non-empty selections from the five registered IDs.
`modules.sh list` and its JSON report describe **configured** selection, not an
authorization manifest; text output explains Recipes is unavailable. Legacy fallback
and the fresh four-module default remain explicit, separate values.

`module-maintenance.mjs verify` verifies Core and available owner schemas/roles. If
a blocked module is configured, its result explicitly identifies the pending part:

```json
{
  "verified": true,
  "enabledModuleIds": ["recipes"],
  "pendingModuleIds": ["recipes"],
  "runtimeModuleIds": []
}
```

For established selections without pending modules, the existing JSON shape remains
unchanged. Planning's recipe data and old APIs stay under their current owner until
the later coordinated migration. Operator purge of pending Recipes is unavailable.

## Verification

The dedicated PostgreSQL tests reconstruct the published populated Core v1, apply
v2, compare all existing Core rows and the original ledger entry, and check explicit
Recipes assignment, retained FK/CHECK drift detection and absence of implicit access.
They also execute the real bundled maintenance CLI against a disposable schema,
verify restricted-role protections without an operational domain module, and prove
pending Recipes cannot be interpreted as an empty purge target.

Unit/UI tests cover configuration, assignment, capability filtering, pre-import
rejection, direct context/schema/purge guards, forged client manifests, admin
selection, and Bash/catalog agreement over every non-empty configuration. The new
focused command is `npm run test:recipes`.

The isolated browser suite globally configures all five IDs. It verifies real admin
selection/auditing, no implicit membership, an explicitly assigned member's Core-only
manifest and denied Recipes/Planning data access. Recipes joins the complete HTTP
method inventory; existing recipe imports and all established modules remain tested.

The pg-mem fixtures normalize only the PostgreSQL-generated name of the old unnamed
module CHECK. Its predicate and the new CHECK stay active; existing AST coverage
settings are preserved. Actual DDL, constraints, rollback, RLS and roles are verified
on PostgreSQL, not inferred from the emulator.

Verified on Node 24.22.2 on 2026-11-08:

- `npm run check`: TypeScript and all 865 regular tests (71 files).
- Full `npm run test:postgres`: 383 tests (33 files) on a task-owned disposable
  PostgreSQL 16 instance, including the actual backup/restore tool case.
- Full `npm run test:e2e`: 55 desktop/mobile browser and HTTP tests with isolated
  PostgreSQL/Keycloak fixtures.
- `npm run check:installer`: Bash syntax and ShellCheck 0.10.0; generated production
  Compose validates for Recipes-only and all five configured IDs using synthetic values.
- `npm run build`: production app and all three operator CLIs.
- Production and full `npm audit`: zero known vulnerabilities in both inventories.
- Changed documentation's relative links and `git diff --check` pass.

These automated results do not constitute human acceptance of the future Recipes
release or a production deployment. The running local instance was not updated.

See the [approved plan](recipes-module-extraction-plan.md),
[ownership/integration contract](recipes-module-contract.md) and
[operator workflow](../household-operations.md). Migration and usable Recipes features
remain #89–#93 work; human acceptance remains separate.
