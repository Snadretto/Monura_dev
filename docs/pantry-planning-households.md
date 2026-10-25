# Pantry and Planning household conversion (#59)

Current status (2026-10-25): the household implementation was user-approved and
merged via PR #67; the evidence below records its earlier owner-specific checkpoint.
See [the current checkpoint](feature-checkpoint.md) and
[Planning acceptance](planning-acceptance.md) for subsequent approval and remaining limits.

The recipe/meal/procurement extension in #68 starts with the
[RP-01 implementation contract](planning/recipe-meal-planning-contract.md).
It specifies separate authorized module transactions and their snapshot limit;
the [recipe UI](planning-recipe-editor.md) and [meal/run foundation](planning-meals.md)
are implemented by #73/#74. [Confirmed Pantry links and authorized stock reads](planning-pantry-stock.md)
are implemented by #75; procurement previews remain subsequent work.

#71 adds [exact quantities and safe Pantry unit changes](pantry-quantity-conversion.md)
inside the existing household transaction, without new tables or changed RLS policies.

#72 appends [Planning v3 recipe/ingredient APIs](planning-recipes.md) with three owning
RLS tables, revision checks and readable versioned snapshots. Planning-only needs no
Pantry schema; existing shopping endpoints and data remain unchanged.

Pantry and Planning services and API routes now run inside the authenticated household
transaction. #62 connects Home through the [household navigation controller](household-navigation.md),
including draft disposal, response lifetimes and household switching. This checkpoint does not complete #55 or
replace the [operator upgrade/provisioning workflow from #63](household-operations.md). The original owner-only checks did not establish independent user/device acceptance.

All service entry points require a live `HouseholdContext`. Their database executors use
`queryHouseholdDatabase` on the admitted transaction's restricted role, never a global
module executor or a nested transaction. The twelve route files retain their URLs,
methods, validation and DTO shapes. Every route admits the server-selected household
before loading its backend. Reads require the session revision; writes additionally
require the session CSRF token and configured external Origin. Successes and errors are
private, non-cacheable responses. Instance administrators still require explicit membership.

Pantry items, zones and standardized definitions belong to one household. Search,
selection, overview, expiry/stock warnings, zone policy checks, propagation and mutations
see only that household. Zone and standardized-item names remain case-insensitively
unique within a household. Quantity increments lock the item to prevent lost updates.
Planning lists and entries have the same ownership; foreign list/item IDs behave as
absent and deletes cannot cascade into another household. List names retain their
existing behavior; no new uniqueness rule is introduced.

The retained Pantry, Planning and Pantry guidance components accept an `apiClient`.
`ModuleHost` supplies the same client to Planning and its optional Pantry extension;
#62 supplies a mount-bound `createHouseholdApiClient` and remounts on context change.
No mutable global household client is introduced. The retained default requester has no
context capability and cannot admit a converted API request. The extension's manifest
requires both modules effective in the selected household. Planning-only displays no
Pantry panel and sends no Pantry requests; each backend also checks its own availability.

## Persistence and upgrade

New immutable migrations are Pantry v3 (`isolate-pantry-by-household`) and Planning v2
(`isolate-planning-by-household`). Historical payloads, names and checksums are unchanged.
All five tables receive a non-null UUID `household_id`, its Core household foreign key,
a household index and forced RLS with the restrictive household/module boundary policy.
Pantry names use household-scoped unique indexes. Inventory-to-catalog and entry-to-list
foreign keys include `household_id` on both sides; privileged imports also cannot forge
cross-household references. Existing IDs, quantities, dates, notes and relationships survive.
The text `storage_zone` DTO remains stable and is resolved against the household's zones.

An empty module can migrate without an anchor. A module with existing rows requires
`monura_legacy_household.singleton_id = 1` to identify the explicitly confirmed original
household. It never infers ownership from a login, active selection or first household.
Disabled modules remain untouched and use the same confirmed anchor when enabled later.
Missing confirmation aborts the new migration before ownership changes; DDL/backfill and
its ledger entry roll back together. The operator confirmation, backup and recovery
workflow belongs to #63; no production anchor or grant was created by this work.

The module initializer validates every immutable ledger row and verifies the latest
applied schema contract under the module migration lock. Earlier schema snapshots describe
earlier versions and cannot validate a later ownership conversion. The latest contracts
check columns, scoped indexes, exact validated composite references and forced RLS policies.
Concurrent runners recheck the current ledger/contract after acquiring the lock.

## Verification

Use Node 24 and `npm run check`, then `npm run build`. With an explicitly disposable
PostgreSQL 16 `MONURA_TEST_DATABASE_URL`, run `npm run test:postgres`. New real-database
suites preserve the fifteen former Pantry/Planning business-rule tests and cover A/B
names and isolation, all service mutations, API foreign IDs, membership/admin boundaries,
Planning-only policy, CSRF/revision/origin, concurrent increments, transaction rollback,
explicit legacy backfill, restart and policy/reference drift. Shared migration tests also
exercise all fifteen module combinations, disabled reactivation and concurrent startup.
UI/network tests cover a shared household client, extension error isolation, request
cancellation and absence of Pantry requests in Planning-only mode.

Verified on 2026-10-07 with Node 24: `npm run check` passed 514 regular tests,
`npm run test:postgres` passed all 85 tests on a disposable PostgreSQL 16 instance,
and `npm run build` passed, including both operator/maintenance bundles.
The temporary schemas, roles and test container were removed after verification.
