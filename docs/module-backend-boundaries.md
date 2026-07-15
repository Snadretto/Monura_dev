# Module backend boundaries

Monura keeps one PostgreSQL database while assigning every application table, route, service, and
migration to exactly one owner. Disabling a module prevents its backend from loading or querying the
database; it does not delete its schema or data.

## Ownership

| Owner | Routes | Tables |
| --- | --- | --- |
| Core | `/api/auth-config`, `/api/health`, `/api/modules`, `/api/session`, `/auth/**` | `monura_module_migrations` |
| Pantry | `/api/items/**`, `/api/zones/**`, `/api/pantry-standard-items/**`, `/api/overview` | `items`, `zones`, `pantry_standard_items` |
| Planning | `/api/shopping-lists/**`, `/api/shopping-items/**` | `shopping_lists`, `shopping_list_items` |
| Budget | `/api/budget/**` and the `/budget` page compatibility entry | all 13 `budget_*` tables |

The unprefixed Pantry and Planning URLs and `/api/budget/categories/demo` remain compatibility
contracts. Route handlers authenticate and check the effective module manifest before dynamically
loading the owning backend. Each service also uses a module-bound database executor, so a direct
call to a disabled service fails before its schema is created or queried.

There are no cross-module foreign keys. Pantry inventory, standardized items, zones, overview,
alerts, expiry state, and quantity/restock mutations remain Pantry-owned. Planning owns shopping
lists only. The optional `pantry-planning` UI extension becomes available when both capabilities are
enabled and composes their public APIs without giving Planning access to Pantry tables.

## Migration lifecycle

Core creates only `monura_module_migrations`. Enabled modules then run their own contiguous,
forward-only chain in deterministic manifest order. The current heads are Pantry 2, Planning 1,
and Budget 4. Budget version 4 adopts the historic marker-based data transformations into the same
locked migration lifecycle.

Core creates its ledger through a dedicated transaction while holding a global PostgreSQL advisory
lock. This prevents two fresh application instances from racing while PostgreSQL creates the same
catalog objects. Each module migration then:

1. obtains the module's PostgreSQL transaction advisory lock,
2. rechecks the ledger after acquiring the lock,
3. validates that its declared SHA-256 matches the canonical SQL/data-migration payload,
4. applies idempotent DDL or data adoption in one transaction,
5. verifies table columns, types, nullability, primary/foreign keys, and required indexes,
6. records its immutable name and checksum in that same transaction, and
7. rolls back both the change and ledger row on failure.

Startup awaits all enabled chains. A service reached independently also verifies its own chain.
Unknown future versions, ledger gaps, changed payloads/checksums, or incompatible legacy object
shapes stop initialization instead of attempting a downgrade or recording a false success. Existing
compatible schema-without-ledger installations are adopted through idempotent migrations; table
names and data are preserved.

An absent `MONURA_ENABLED_MODULES` value still enables all modules. A clean Planning-only database
creates Core and Planning objects only. Adding Pantry or Budget later runs only the newly enabled
chain. Removing a module from the setting leaves all of its tables, ledger history, IDs, and rows in
place; re-enabling it applies any newer versions before serving requests.

Legacy Budget `seed_version` markers are adopted non-destructively. Monura records the compatible
reset marker but never treats the presence of a historic seed marker as permission to delete Budget
rows.

## Purge contract

Ordinary disable and remove operations never purge. The backend exposes a separate maintenance
contract for a future installer command:

- `planModuleDataPurge(moduleId)` requires the module to be disabled and returns the exact allowlisted
  tables, existence flags, row counts, applied versions, and a SHA-256 plan hash.
- `purgeModuleData(moduleId, expectedPlanHash)` reacquires the migration lock, rebuilds the plan, and
  rejects stale hashes before changing anything.
- Tables are dropped in explicit foreign-key-safe order without `CASCADE`; only the selected module's
  ledger rows are removed.
- A module must remain disabled throughout the transaction. Core and bulk/all-module purge are not
  valid targets.

The installer remains responsible for stopping application traffic, creating and verifying a fresh
backup, presenting the plan, and obtaining explicit human confirmation before it invokes this
contract.

## Deployment, recovery, and rollback

No data migration requires a volume replacement. Deploy the new image and recreate only the Monura
application container; startup migrates enabled modules before it accepts traffic. Backups continue
to include disabled module tables.

There are no automatic down migrations. If a migration fails, repair the cause and restart; the
failed version is rolled back and retried. An older post-boundary image refuses a database containing
unknown newer ledger versions. Rolling back to a pre-boundary image is not a safe way to preserve a
reduced schema because the old global bootstrap recreates every module; use the pre-deployment
database backup when such a rollback is unavoidable.
