# Confirmed stock bookings (#81)

Implementation contract, 2026-12-07. No deployment or human
acceptance is implied. Public recipe search remains deferred.

## Ownership and commit boundary

Purchase put-away requires Planning + Pantry. Cooking confirmation requires Recipes
+ Pantry. The third module is not needed. Source data is read in its authorized
owner transaction under the existing household coordination lease; a process-local,
purpose-bound proof admits it to Pantry. Requests never supply trusted snapshots,
household IDs or identity links inferred from names.

Only Pantry writes: physical stock, a frozen source record and an immutable booking
event commit together. Planning shopping state and Recipes meals are not rewritten
as a second acknowledgment. Thus a failure before the Pantry commit changes nothing;
a lost response after commit is recovered from the Pantry receipt. This is not a
cross-owner database transaction. Every owner step revalidates membership, effective
modules, captured revision and POST CSRF; advisory coordination precedes Core locks.

## Explicit review

Checking a shopping item does not change stock. Put-away explicitly confirms actual
quantities and existing positions, or a new catalog-linked lot with zone/best-before.
The source must be a picked shopping item. One manual list item identifies one
purchase occurrence; another purchase needs another item. Generated purchase
generations remain distinct. Corrections amend the original occurrence.

A planned meal identifies one cooking occurrence. Its saved recipe snapshot and
current explicit ingredient links provide the review source. Every ingredient must
have confirmed lot allocations or an explicit omission reason. Actual amounts can
differ from suggestions. Names and singular/plural spellings never link stock.
Cooking only accepts the ingredient's stable catalog integer-ID/UUID pair and
compatible dimensions. No negative stock, unit relabelling, implicit package sizes
or precision loss is accepted. Quantities use exact arithmetic before existing
Pantry decimal storage; unsupported legacy quantities require explicit repair.

## Idempotency, history and corrections

The browser retains a UUID and normalized immutable request across network errors
and close/resume. A committed identical request returns its saved receipt before
live source/stock revalidation. Reusing that UUID with different input conflicts.
A unique source occurrence prevents two clients with different UUIDs from posting
the same purchase/meal twice. Household scopes remain independent.

Pantry owns append-only source roots and revisioned events. History has no foreign
keys into source modules or live stock rows, so source/position deletion cannot
erase provenance. New events record actor identity, reason, allocations and before/
after quantities. Ordinary roles cannot update/delete roots or events. Purging
Pantry is still an explicit, backed-up module lifecycle action.

Corrections supply an expected booking revision and a reason. They replace the
confirmed allocation set by applying only the difference from the prior event.
Reversal is an explicit compensating event, not deletion. All affected positions
are validated/locked under the existing Pantry mutation mutex; insufficient stock,
missing/reassigned original positions, stale selections or unrepresentable units
abort the entire correction. Reversal never clips a balance to zero. New lots,
stock changes and the event roll back together on any later failure.

Pantry-only history/corrections operate on its own frozen provenance and remain
available if an originating item/meal is removed or the other module is disabled.
They do not authorize new reads from the source module. New initial bookings still
require both effective owners. Historical actors/IDs are not automatic grants.

## User interface and API

Planning's effective `pantry-planning` extension contributes **Put away purchases**.
The Recipes week plan's effective `recipes-pantry` extension contributes **Record
cooking consumption**. Pantry itself provides **Stock booking history**, without
requiring either source module. Opening an editor loads its workspace; mounting a
module does not issue additional booking requests. New rows never preselect a stock
identity. Cooking suggestions are scaled to base units for display, but actual
quantities and every omission must be reviewed explicitly. Lots can be split.

Closing a drawer retains its in-memory draft. A network/5xx or malformed success
response freezes the exact request until an identical retry resolves its result.
A definite validation/conflict response leaves an editable draft; **Refresh stock
and history (discard editor)** explicitly discards that draft. Household/module
disposal aborts requests through the captured client and existing workspace guards.
Drafts are not written to browser storage. After a page reload, the persisted source
uniqueness rule still prevents duplicate posting; consult Pantry history to recover
the receipt. A newly generated UUID cannot bypass that rule.

| Endpoint | Methods | Required effective owners | Result |
| --- | --- | --- | --- |
| `/api/planning/stock-bookings` | GET, POST | Planning + Pantry | Purchase workspace / confirmation |
| `/api/recipes/stock-bookings?from=YYYY-MM-DD&to=YYYY-MM-DD` | GET; POST without query | Recipes + Pantry | Cooking workspace / confirmation |
| `/api/pantry/stock-bookings` | GET | Pantry | Stock and recent independent history |
| `/api/pantry/stock-bookings/[id]` | GET, PUT | Pantry | Booking history / replacement correction |
| `/api/pantry/stock-bookings/[id]/reverse` | POST | Pantry | Compensating reversal |

There are no legacy aliases for these new routes. All responses are private/no-store.
Write failures follow the existing validation (400), admission (401/403/404), tagged
`planning_conflict` (409) and unavailable-integration (503) contracts. Initial POST
returns 201; an identical replay returns 200. Corrections/reversals return 200.

Initial confirmations accept only `operation_id` (UUID), `source_id`, the workspace's
`expected_source_fingerprint`, `confirmed: true`, `lines`, `skipped`, and `reason`.
Each line supplies a positive exact decimal string `quantity` (at most 3 places),
`unit`, and either `item_id` + `expected_fingerprint` or a purchase `new_position`
(`standard_item_id`, immutable `reference_id`, `zone_id`, `best_before` date/null).
Cooking additionally requires `ingredient_id`; omissions use `ingredient_id` and
nonempty `reason`. Unknown fields, implicit packs and quantity truncation are refused.
Corrections replace source fields with `expected_revision` and require a reason;
reversals accept only operation ID, expected revision, confirmation and reason.

Workspace lists are bounded: at most 500 picked purchase sources, 200 meals in the
requested range and 50 recent bookings with their latest receipt. A booking GET
returns the latest 100 events, ascending, and always the current receipt. Supply
`before_revision=<positive integer>` for earlier pages. The history UI supports
lookup by receipt booking UUID and loading earlier revisions. No history is deleted
at these display limits. Each receipt includes its operation UUID and booking UUID.
A reversed occurrence remains reserved; an explicit correction can reopen its
allocation, while a new actual purchase/meal needs a new source occurrence.

## Existing environments and operations

Pantry v5 adds only two empty owning tables. It neither backfills stock movements
nor rewrites catalog identities, item quantities, shopping items or meals. Existing
free-text names (for example **Ei/Eier**) stay unchanged. Cooking requires the
explicit catalog link, while a purchase position is explicitly selected by the user.
No reset or recreation of an existing household's food inventory is required.

Use the existing reviewed installer maintenance/backup/upgrade flow for deployment;
do not run test migrations against a user database. Disabled modules retain history.
Pantry purge includes events before roots, with the existing explicit confirmation
and verified backup. Re-enabling without purge retains all receipts and source
reservations. Ordinary data deletion cannot remove immutable booking history.

## Verification and release

### Human walkthrough (pending)

Use a test household after a separately authorized deployment:

1. With Planning + Pantry effective, check a shopping item. Verify stock stays
   unchanged. Open **Put away purchases**, choose the item and explicitly select
   an existing lot or a catalog identity, zone and expiry for a new lot. Split the
   actual quantity if needed. Confirm and compare stock with its saved receipt.
2. Close/reopen an edited drawer before confirming; the draft must remain intact.
   A repeated source confirmation must direct you to its history rather than add
   stock again. The automated browser test separately simulates a lost response
   and verifies that the frozen confirmation reuses its exact operation UUID.
3. With Recipes + Pantry effective, link an ingredient to the intended catalog
   identity, plan a meal, then open **Record cooking consumption**. Review actual
   amounts and lots; explicitly explain any ingredient not taken from Pantry.
   Planning is not needed for this flow. Verify stock and the cooking receipt.
4. Open Pantry's **Stock booking history**. Correct a booking using replacement
   totals and a reason, then reverse it. Confirm earlier revisions remain visible.
   A correction needing unavailable stock or a deleted original position must
   leave all balances and the saved revision unchanged.
5. Verify both flows respect household/module changes, and history remains
   independently accessible with Pantry alone. Existing names such as Ei/Eier
   must remain unchanged and must never establish an automatic ingredient link.

Append Pantry migration v5; retain all historical checksums and the v4 verifier's
catalog, RLS, foreign-key and immutable-reference checks. New history tables need
forced household RLS, composite references, uniqueness and trigger verification,
module ownership/purge registration and restricted-role verification.

Use disposable real PostgreSQL for replay, distinct-key duplicates, concurrent
consumption/corrections, unit changes, rollback after lot creation, lost response,
stale/forged proofs, revoked grants, cross-household RLS, immutable history and
migration drift. Exercise the two-module matrix and browser draft/retry/review
flows. Run shared boundaries, full check, production build and installer checks.
Never use application data as test fixtures or deploy migrations implicitly.

### Automated evidence (2026-12-07)

Feature commit: `3c911e5`. Review: [draft PR #119](https://github.com/Snadretto/Monura_dev/pull/119),
stacked on the independent security/test corrections in #118.

- Node 24 `npm run check`: TypeScript and **906 tests in 75 files** passed.
- Disposable PostgreSQL 16 `npm run test:postgres`: **501 passed in 38 files**;
  the two optional real-archive cases were explicitly skipped without the tools
  setting, then **both passed separately** with `MONURA_TEST_POSTGRES_TOOLS_CONTAINER`
  pointing to that same disposable service. No archive case remains unverified.
- The PostgreSQL run includes **22 new #81 cases**: v4-to-v5 upgrade and rollback,
  weakened schema/RLS/index/trigger rejection, exact replay and competing attempts,
  the independent two-owner matrix, source/position changes, new-lot rollback,
  shortages, omissions, corrections, reversal, unit conversion, immutable history,
  cross-household writes, forged proofs and live session/grant revocation.
- `npm run test:recipes:browser`: **18 passed**, desktop light and mobile dark.
  Synthetic APIs cover preserved drafts, an uncertain response and identical retry,
  correction/reversal, explicit omission, split-lot controls and captured headers.
- `npm run build` (including operator CLIs) and `npm run check:installer` passed.
  The build retains the existing unrelated CSS autoprefixer warning.

The archive runs verify real database/upload/configuration restore and the matching
published old operator; they do not constitute a fresh end-to-end Keycloak/browser
recovery run. That release-level run, human walkthrough and deployment remain
separate. At the initial review handover, the local Docker application had not
been upgraded for #81; the separately requested update is recorded below. GitHub CI is
independent of these local results and must be checked on the final PR head.

### Requested local test deployment (2026-12-07)

The user explicitly requested the update before merging. The local instance at
`http://localhost:8000` now runs immutable runtime commit `01a8d4a` (Node 24.23.0,
Next 15.5.29), with its own dependency/cache volumes and Pantry v5. Production
infrastructure, global module selection and household grants were not changed.

The app and local identity provider were quiesced for a verified consistent backup
of the application DB, Keycloak DB, uploads and private configuration. The offline
operator applied only Pantry v5 and verified owning schemas/restricted grants.
Existing application rows and original migration entries are unchanged; only the
expected v5 entry and two empty history tables were added. The original recovery
database, immutable ownership journal and upload contents are preserved.

Real member/admin login, all existing owning APIs, all three new booking workspaces,
confirmation/CSRF rejection and logout passed. Real desktop/mobile browsers opened
purchase, cooking and history dialogs and checked retained editor state/layout.
Browser domain mutations were blocked, and no stock booking was posted. A final
fingerprint comparison confirms unchanged domain data/uploads; normal login/audit
metadata is allowed to advance. Human workflow acceptance remains pending.

Local read-only source binds need the normal generated build directories before
Docker can mount the dependency/cache volumes. The first container preflight
stopped before any migration because these mountpoints were absent; the old app
was restored with v4 intact. After the regular release install/build and bytewise
verification of tracked source against the commit, a fresh backup/retry completed.
Both backups and the scoped recovery history remain private and retained. The
local update journal is complete; no production rollout or PR merge was performed.

### Explicit merge authorization (2026-12-12)

After merging prerequisite PR #118, the user explicitly requested merging #119.
The PR now targets `main` and incorporates the accepted #96 closeout, security
patch and final-PostgreSQL-server readiness fix from #118. The merge request
authorizes completing review/integration and merging #119; it supplies no separate
itemized manual-test or physical-device report. Earlier pending statements above
describe their dated checkpoints and are not inferred from automated green tests.
The walkthrough is retained for future verification. #81 is linked for closure
when the PR merges; no additional deployment follows from this request.
