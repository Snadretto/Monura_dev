# Budget household conversion (#60)

Current status (2026-10-25): the household implementation was user-approved and
merged via PR #67; the evidence below records its earlier owner-specific checkpoint.
See [the current checkpoint](feature-checkpoint.md) and
[Planning acceptance](planning-acceptance.md) for subsequent approval and remaining limits.

Budget services and all `/api/budget/**` routes require an authenticated, current
household transaction. A live `HouseholdContext` supplies the restricted database
connection; there is no global database or maintenance fallback. Session revision,
CSRF/Origin, membership and effective module assignment are checked before backend
loading. Instance administration alone never grants Budget access.

## Persistence and upgrades

Budget v5 appends to the immutable v1–v4 migration chain. All 13 owned tables have
non-null household ownership, forced RLS and verified restrictive policies. Settings
use `(household_id, key)` as their primary key. Period month keys, category/scenario
plans and recurring occurrence keys are unique within their household. References
include both household and ID, including the receipt-to-transaction back-reference.
Optional references use column-selective `SET NULL` so deleting a linked object
cannot clear the required household ID.

Existing Budget rows require the explicitly confirmed `monura_legacy_household`
anchor. Migration never infers ownership from a login or active household. It locks
all owned tables and preserves IDs, money, settings, periods and relationships in
one transaction with its ledger entry. Failure rolls back both schema and data.
Disabled Budget is migrated only when enabled again, using the same explicit anchor.

The historical v4 program writes five technical version markers even on an empty
installation. Without an anchor, v5 retires only those exact key/value pairs; the
migration ledger preserves completion of v4. Any domain row, custom setting or
modified marker still requires confirmed ownership. If that check fails, retirement
of the technical markers also rolls back. With an anchor, all markers are retained.
Fresh installation creates no demo data, categories or household. Recommended
categories are an explicit, idempotent operation per household.

## Calculations and concurrency

Financial rules and DTOs remain unchanged. Each household has its own periods,
current/target plans, annual start month, reserve balances, goals, creditor payments,
receipt drafts and category suggestions. No process-wide business-ready marker
skips initialization for another household.

Public Budget service operations take a transaction advisory lock keyed by household.
This serializes generation, automatic posting, corrections and compound mutations
across requests/processes. A different household uses a different key. Annual
calculation processes months sequentially on its admitted connection, including
salary periods overlapping calendar months. The household-scoped occurrence index
backs up idempotency. Cancelled/paid occurrences retain existing financial behavior;
automatic posting remains request-driven, with no background scheduler.
Receipt confirmation locks the draft and creates at most one transaction.

## Exports and UI handoff

JSON/CSV exports select only the active household and return `private, no-store`
with `Vary: Cookie`. The export DTO remains stable; no full database export is exposed.
The retained Budget component accepts the mounted household API client. Export
buttons download through that captured context rather than navigating to an API URL;
they preserve cancellation and discard late responses after unmount. A temporary
object URL is revoked after downloading. A client without household download support
cannot initiate an unscoped export.

#62 connects the module shell through the [household navigation controller](household-navigation.md)
and resets client/draft lifetimes during switching. Vehicles conversion is implemented in #61. This issue
does not deploy the branch or establish user acceptance.

## Verification

- `postgres-budget-rules`: all 21 retained financial/business regression cases run
  through real household transactions on PostgreSQL.
- `postgres-budget-tenancy`: A/B isolation across all tables, membership/module
  denial, foreign IDs/associations, every composite FK including maintenance writes,
  parallel dashboard/year generation, receipt confirmation, cancellation/corrections,
  recommendations and authenticated private exports/session switching.
- `postgres-budget-migrations`: fresh install, anchored/unanchored full legacy
  fixtures, settings-only ownership, atomic rollback, restart verification and
  restrictive purge/reinstall of the receipt/transaction cycle.
- Shared boundaries, migration checksums, API client and Budget UI request lifetime
  tests remain part of `npm run check`; SQL properties require `npm run test:postgres`.

Verified for this change: `npm run check` (498 tests plus TypeScript),
`npm run test:postgres` (121 tests on a separate disposable PostgreSQL 16 database),
and `npm run build` including both maintenance/operator CLI bundles.

The original owner-only checks did not establish independent user/device acceptance.
