# Module backend boundaries

[#81 stock bookings](planning/stock-booking-contract.md) keep source reads in their
own Planning/Recipes transactions under `stock-purchase` / `stock-cooking` leases.
Pantry alone owns the physical write and immutable v5 history tables. The two-source
combinations do not require the third module. Pantry-only correction uses frozen
owning provenance and never reopens a source module executor. New owning routes
load their backend only after admission; the shared integration host dispatches
through separately authorized owner steps.

Read the [household feature checkpoint](feature-checkpoint.md) for the connected entry flow
and release constraints, and [development commands](development.md) for focused verification.

Monura keeps one PostgreSQL database while assigning every application table, route, service, and
migration to exactly one owner. Disabling a module prevents its backend from loading or querying the
database; it does not delete its schema or data.

## Ownership

The user-approved [Recipes extraction (#86)](planning/recipes-module-extraction-plan.md)
is integrated through [#93's owning runtime and recovery](planning/recipes-module-acceptance.md).
Recipes v1 and Planning v7 initialize independently for fresh selections. Existing
Planning v6 data moves only through [#89's explicit offline handover](planning/recipes-module-handover.md);
incomplete preparation remains durably blocked. #90 supplies owning canonical APIs
and exact aliases, #91 supplies the own UI, and #92 supplies separate owner steps,
proofs and mutex coordination. #87's isolated prototype remains a separate proof.

| Owner | Routes | Tables |
| --- | --- | --- |
| Core | `/api/auth-config`, `/api/health`, `/api/modules`, `/api/session`, `/api/households/**`, `/api/admin/**`, `/auth/**`, `/households`, `/admin` | `monura_module_migrations`, `monura_core_migrations`, `monura_identities`, `monura_households`, `monura_household_memberships`, `monura_household_modules`, `monura_household_audit`, `monura_legacy_household` |
| Pantry | `/api/items/**`, `/api/zones/**`, `/api/pantry-standard-items/**`, `/api/overview` | `items`, `zones`, `pantry_standard_items` |
| Planning | `/api/shopping-lists/**`, `/api/shopping-items/**`, `/api/planning/procurement-runs/**`; source-dependent writes through Recipes integrations | Four retained tables after v7; v6/historical services still retain the seven legacy recipe tables before explicit handover |
| Budget | `/api/budget/**` and the `/budget` page compatibility entry | all 13 `budget_*` tables |
| Recipes | `/api/recipes/**` book/ingredients/meals/starters/import, stock/link integrations and exact old aliases | Seven canonical `recipes_*` tables; fresh owning initialization or explicit offline transfer; no foreign owner access |
| Vehicles | `/api/vehicles/**` | `vehicles`, `vehicle_mileage_entries`, `vehicle_energy_entries`, `vehicle_events`, `vehicle_event_items`, `vehicle_service_schedules`, `vehicle_event_documents`, `vehicle_technical_profiles`, `vehicle_technical_attributes`, `vehicle_tire_sets`, `vehicle_tire_mounts`, `vehicle_documents`, `vehicle_vignettes`, `vehicle_leases`, `vehicle_ocr_drafts`, `vehicle_ocr_draft_items` |

The unprefixed Pantry and Planning URLs and `/api/budget/categories/demo` remain compatibility
contracts. Route handlers authenticate and check the effective module manifest before dynamically
loading the owning backend. All domain services require a live `HouseholdContext` and reuse its restricted transaction.
Vehicles uses the same boundary for SQL, files and OCR; no service initializes a schema through
a privileged executor.

The Core household tables and [authentication handoff](household-authentication.md)
were introduced by #55 and integrated through #64. Migrations seed no households, identities, admins or legacy
ownership; verified login may create an ordinary identity reference without grants. Pantry/Planning services and routes are [household-bound](pantry-planning-households.md).
Budget services and routes are [household-bound](budget-households.md). Vehicles and files are [household-bound](vehicles-households.md) by #61.
See [Household tenancy foundation](household-tenancy-foundation.md) for the
foundation contracts and their historical implementation boundaries.
The subsequent [household execution boundary](household-access-boundary.md) provides transaction-local
authorization, restricted role/RLS checks and composite-reference verification. It rejects
unconverted module schemas. `withHouseholdApiTransaction` supplies authenticated session snapshots
for converted routes; preliminary guards followed by global SQL are not an access boundary. Normal domain callbacks through
that boundary cannot open the privileged pool used for migration/maintenance. SQL remains trusted
server code; operator role/grant provisioning and each module's ownership migration are still required.
Core administration and the [operator bootstrap/recovery CLI](instance-administration.md) now share
a serialized, audited mutation contract. Admins have no implicit domain bypass; explicit membership,
including audited self-enrolment, is required. The operator CLI is not an online endpoint. Module
purge cannot delete Core identities, memberships, audit history or administrative grants.

There are no cross-module foreign keys. Pantry inventory, standardized items, zones, overview,
alerts, expiry state, and quantity/restock mutations remain Pantry-owned. Planning owns shopping
lists and retained procurement/history tables after v7. Recipes owns the
[canonical recipe/ingredient APIs](planning/recipes-module-api.md). The optional `pantry-planning` UI extension becomes available when both capabilities are
enabled and composes their public APIs without giving Planning access to Pantry tables.

The [#76 whole-run calculator](planning-demand.md) in `lib/planning-demand.ts` imports
only pure quantity/calendar runtime helpers and shared types. It receives checked owner
reads, performs no I/O and grants no module/household authority. Its results and expiry
decisions do not replace #75's private server proof or #77's fresh-read confirmation.

[#92](planning/recipes-module-integrations.md) replaces the old two-owner orchestrator
with a Core mutex/lease coordinator. All required effective grants are checked before
backend loading; each owner uses a separate restricted transaction and immutable,
purpose/run/range-bound proof. Final Planning list/run/receipt writes remain atomic.
Recipes source changes invalidate full input fingerprints without a second Planning
write. Required table privileges follow the verified owning version, including the
four-table Planning v7 inventory; all accessible policies/roles/references remain checked.

## Migration lifecycle

Core creates the existing module ledger and runs its separate checksummed chain tracked in
`monura_core_migrations`. Core version 1 adds the six household/identity data tables listed above,
without changing existing domain rows or assigning access. Core v2 widens only the household
module CHECK to accept Recipes and verifies the retained v1 schema and historical checks.
It does not create assignments. Runtime-ready enabled modules then run their own contiguous,
forward-only chain in deterministic manifest order. The current heads are Core 2, Pantry 4,
Planning 6, Budget 5, and Vehicles 11. The separately staged operator chain reaches
Recipes 1 / Planning 7 and verifies complete owning end contracts. Runtime migration
and domain admission reject a prepared handover until the integrated release.
Vehicles version 2 adds mileage and fuel/charging history; version 3 adds
service, repair, cleaning, modification events, and their cost items without changing existing records.
Planning v3 appends the household recipe/ingredient schema, with UUIDs, quantity checks,
composite references and forced RLS. Shopping data and v1/v2 migration payloads stay unchanged;
the restricted role must receive the new table grants through the existing operator workflow.
Vehicles version 4 adds tire sets and mounting intervals.
Vehicles version 5 adds private document metadata and generic vignettes/permits. Document binaries
remain outside PostgreSQL in the Vehicles-owned directory of the protected upload volume.
Vehicles version 6 adds the one-contract-per-vehicle leasing table, including its optional protected-document link.
Vehicles version 7 adds typed/flexible technical data, next-service schedules, and protected event-document links.
Vehicles version 8 adds review-only invoice OCR drafts and line items. OCR confirmation atomically
creates an itemized event; recognition itself never contributes to vehicle costs.
Vehicles version 9 adds nullable inclusive period dates to the existing energy table for periodic
electricity totals. Existing entries remain unchanged single records. A check constraint restricts
periods to electricity/kWh with no odometer or full-charge flag. Prior schema contracts allow the
new columns on restart; their migration payloads/checksums remain unchanged. Per-vehicle row locks
serialize energy mutations and overlap validation. Period costs use the existing cost source once;
no other module or Core table changes.
Budget version 4 adopts the historic marker-based data transformations into the same
locked migration lifecycle.

Core creates both ledgers and applies/verifies its own migrations through a dedicated transaction
while holding the global Core PostgreSQL advisory lock. Its bootstrap, schema checks and recorded
versions roll back together on failure. This prevents two fresh application instances from racing
while PostgreSQL creates the same catalog objects. Each module migration then:

1. obtains the module's PostgreSQL transaction advisory lock,
2. rechecks the ledger after acquiring the lock,
3. validates that its declared SHA-256 matches the canonical SQL/data-migration payload,
4. applies idempotent DDL or data adoption in one transaction,
5. verifies table columns, types, nullability, primary/foreign keys, and required indexes,
6. records its immutable name and checksum in that same transaction, and
7. rolls back both the change and ledger row on failure.

Startup awaits all enabled chains. A legacy service reached independently also verifies its own chain.
Converted services use the admitted transaction and never initialize through a privileged executor.
The initializer validates every immutable ledger row, then verifies the latest applied schema contract
under the module migration lock. Superseded schema snapshots do not describe the current shape.
Pantry v3 and Planning v2 add explicit household backfill, scoped names, composite references and RLS.

Pantry v4 adds stable UUID references and an immutable-reference trigger. #92's
[ingredient-stock integration](planning/recipes-module-integrations.md) now owns
`/api/recipes/pantry-stock` GET and `/api/recipes/ingredients/[id]/pantry-link`
PUT/DELETE; both old Planning URLs are exact aliases. All methods require Recipes +
Pantry and an admitted coordination. The three-owner procurement routes and two-owner
run source writes are explicit guarded exceptions to single-owner routes, never a
shared owner context or SQL join. Planning-only retains own run reads/termination.
Unknown future versions, ledger gaps, changed payloads/checksums, or incompatible legacy object
shapes stop initialization instead of attempting a downgrade or recording a false success. Existing
compatible schema-without-ledger installations are adopted through idempotent migrations; table
names and data are preserved.

An absent `MONURA_ENABLED_MODULES` value enables the pre-Vehicles Pantry/Planning/Budget set for
legacy compatibility. A clean Planning-only database creates Core and Planning objects only. Adding Pantry, Budget, or Vehicles later runs only the newly enabled
chain. Removing a module from the setting leaves all of its tables, ledger history, IDs, and rows in
place; re-enabling it applies any newer versions before serving requests.

Legacy Budget `seed_version` markers are adopted non-destructively. Monura records the compatible
reset marker but never treats the presence of a historic seed marker as permission to delete Budget
rows.

Vehicles version 10 adds all sixteen household owners, composite references and forced RLS.
It assigns existing flat file metadata to the confirmed legacy household without moving bytes;
new files use household directories. See [Vehicles households](vehicles-households.md).

## Purge contract

Ordinary disablement never purges. `installation/modules.sh purge <module>` is the separate
destructive entry point and invokes the backend maintenance contract:

- `planModuleDataPurge(moduleId)` requires the module to be disabled and returns the exact allowlisted
  tables, existence flags, row counts, applied versions, protected-file count/size/content fingerprint, `scope: "all-households"`, and a SHA-256 plan hash.
- `purgeModuleData(moduleId, expectedPlanHash)` reacquires the migration lock, rebuilds the plan, and
  rejects stale hashes before changing anything.
- The verified owned tables are dropped together without `CASCADE`, supporting internal
  receipt/transaction cycles while external dependencies still prevent deletion; only the selected module's
  ledger rows and protected upload directory are removed.
- A module must remain disabled throughout the transaction. Core and bulk/all-module purge are not
  valid targets.

The shell command prints the allowlisted owned tables, existence and row counts, applied migration
versions, **all-households** scope, and plan hash before doing destructive work. Monura stays stopped
for purge; the fresh full backup temporarily pauses Keycloak too and restores its prior running
state. The operation rebuilds the plan, and then requires either
exact `PURGE <module>` input or the exact target-bound automation flag
`--confirm-purge-module-data=<module>`. The final hash is passed to `purgeModuleData`, which rejects a
plan changed since confirmation. The target's tables and ledger rows are the only deleted database
objects; all Core tables (including household assignments and audit), other module state, Keycloak,
database containers, and other modules'
upload directories remain outside the purge boundary.

## Deployment, recovery, and rollback

No data migration requires a volume replacement. Deploy the new image and recreate only the Monura
application container; operator verification migrates enabled modules and provisions the restricted
role before start. Production startup rechecks legacy ownership and role boundaries. Backups continue
to include disabled module tables. Installer module changes persist the canonical non-empty module
set atomically, validate Compose, and restore the prior set/application container if the target does
not become healthy. This selection rollback is not a schema rollback: any safely committed module
migration and all module data remain present but disabled.

Install/retry, module changes, purge, update, backup, and restore share an atomic-directory
maintenance lock. Multi-step operations publish a private stage journal that `status.sh` reports.
Rerunning an interrupted module mutation resumes the target or restores the prior selection;
rerunning an interrupted purge first restores the app's previous running/stopped state and then
creates a new plan and fresh backup. Current-format backups are published only after database/upload
archive and checksum verification and contain a manifest, canonical module selection, protected
upload archive, and `COMPLETE` marker. Both writers remain stopped throughout the database/file
snapshot; private recovery state preserves their prior running states.
Restore validates checksums and archives plus current-format metadata before stopping traffic and
persists that backed-up selection; legacy backups or deployments without a module setting default to
the pre-Vehicles Pantry/Planning/Budget set.

There are no automatic down migrations. If a migration fails, repair the cause and restart; the
failed version is rolled back and retried. An older post-boundary image refuses a database containing
unknown newer ledger versions. Rolling back to a pre-boundary image is not a safe way to preserve a
reduced schema because the old global bootstrap recreates every module; use the pre-deployment
database backup when such a rollback is unavoidable. Full operational commands, exit codes, and
failure recovery steps are documented in [`installation/README.md`](../installation/README.md).

First-household confirmation, disabled-module ownership, explicit job/cache contexts and the local
Portfolio #48–#54 handover are in [Household operations](household-operations.md).
