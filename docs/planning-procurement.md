# Stored shopping previews and confirmed list synchronization (#77)

Current extraction checkpoint (#92): [authorized stock/run/shopping integrations](planning/recipes-module-integrations.md)
are connected under their own effective module combinations. Canonical stock/link routes
are Recipes-owned, source proofs and full fingerprints protect separate owner steps,
and final list/run/receipt writes stay atomic. Production rollout/startup remains gated
through #93; dated earlier release evidence below remains historical.

Planning implements RP-08 of [Epic #68](https://github.com/Snadretto/Monura_dev/issues/68)
using [saved meals/runs](planning-meals.md), [authorized Pantry reads](planning-pantry-stock.md)
and the [whole-run calculator](planning-demand.md). Week plan offers **Shopping preview**
only with both effective modules. Creating a preview stores a review; only explicit
confirmation changes its selected shopping list. Neither action books physical stock.

## Separate owner transactions and fresh confirmation

Both integration routes use `withPantryPlanningIntegration` outside owner callbacks.
Each step completes its own `withHouseholdApiTransaction`, rechecks both grants and
the original household/identity/session revision, then loads that owner's backend.
Planning never executes Pantry SQL or receives a Pantry-authorized database executor.

1. Planning locks its household mutation advisory lock, then the run and generated
   positions. It reads the full run period, saved meal snapshots, current relevant
   ingredients, target list identity/name and generated/purchased positions.
2. Pantry reads a coherent server snapshot under its own transaction. The frozen
   object carries #75's private in-process proof; JSON copies cannot authorize writes.
3. Planning reacquires its lock/run, checks unchanged complete inputs and computes
   and stores the preview, or revalidates the stored preview before confirmation.

Canonical SHA-256 input fingerprints include sorted meals, current ingredient/link
revisions, the run/target and complete generated generations/metadata. Stock fingerprints
include relevant reference pairs, catalog identities/units and raw positions across
zones. Fetch timestamps and unrelated/free stock do not make an identical read stale.
Missing/replaced references are included. Stored snapshots are server reads; requests
cannot supply claimed stocks, fingerprints for totals, generated quantities or provenance.

Previews have random UUIDs, contract version 1, authenticated identity/context revision,
the expected run revision, server creation time and **15-minute** expiry. Unconfirmed
previews are immutable. Confirmation validates decisions and every required review ID,
rereads current Planning/Pantry data, compares both fingerprints and recalculates.
Expiry, changed input/stock, decision changes or competing confirmations return 409
without a list mutation. The UI requires a new consciously reviewed preview.

The run lock serializes confirmations with meal, ingredient/link and generated-item
mutations. List writes, run revision increment and confirmation receipt commit together.
The receipt stores the final calculation/decisions, actual stock read time/fingerprint,
run revision and created/updated/removed item IDs. A database trigger prevents altering
or deleting previews and receipts; the only permitted update fills confirmation once.

An identical normalized confirmation request returns its saved receipt before checking
expiry/current run state or reading stock again. Replays cannot restore an old list or
write twice, including after items were subsequently picked or the run was closed.
Different decisions under a used preview ID return 409. Replay still requires current
authorization, both effective modules, the original preview identity and context revision.

This is a time-bound stock snapshot, not a cross-module reservation. Pantry may change
after its read commits. Each future preview/confirmation reads afresh. Real storage and
consumption bookings remain separate (#81); an unavailable Pantry step never becomes
zero stock or an assumed successful list update.

## Shopping ownership and purchased generations

Existing rows acquire only `source=manual`, empty provenance and null generated fields.
Names, free-text amounts/units, checked state, IDs and notes are preserved. A manual
item named Rice never merges with or offsets a generated Rice item.

Generated items have `source=recipe_run`, run/ingredient IDs, canonical g/ml/pcs quantity
and copied meal origins. One partial unique index permits at most one **open** row per
household/run/ingredient. Confirmation updates only open generated amounts, units and
origins, preserving user-edited names, details and notes. Zero/no-longer-needed open
rows are removed. Manual and checked rows remain unchanged.

Marking a generated item picked freezes that row's structured quantity and origins and
assigns a new purchase-generation UUID. It does not increase stock. Every later preview
requires one explicit decision for every checked generation, even after its last meal
was removed:

| Decision | Effect |
| --- | --- |
| `recorded_in_pantry` | Confirms separate Pantry maintenance; only freshly read stock counts. No additional deduction for the purchase. |
| `purchased_not_stocked` | Confirms a still-available quantity from zero through that frozen purchase amount. It offsets shortage separately, never as additional Pantry stock. |

The preview separately shows physical-stock shortage, confirmed unstocked purchases,
surplus, exact open need and rounded open purchase. Surplus requires explicit
`accept_surplus=true` on the contributing purchase decisions. Rounding happens after
this deduction: up to 0.001 g/ml or whole pcs, with final rounding extra visible.
Unmeasured notes retain null amounts and individual manual-review entries.

Changing generated amounts/units through ordinary item CRUD is rejected. Deleting an
active generated row requires preview recalculation or explicit run cancellation.
Metadata remains editable; checking/reopening locks the run first and changes its
revision. Reopening conflicts if another open generated row already exists. Cancelling
removes only open generated rows, preserving manual items, checked generations and
receipts. Close requires no open generated rows plus separate stock-reconciliation
confirmation. Changing target list is forbidden once any generated row exists.
Terminal-list deletion clears its historical optional run link and retains JSON receipts.

## APIs and DTOs

| Route | Payload and response |
| --- | --- |
| `POST /api/planning/procurement-runs/[id]/preview` | `{ expected_revision, expiry_decisions?, purchase_decisions? }` → 201 `{ preview }`. |
| `POST /api/planning/procurement-runs/[id]/confirm` | `{ preview_id, expected_revision, acknowledgements, expiry_decisions, purchase_decisions }` → `{ confirmation }`. Both decision arrays are required, even when empty, and must equal the saved, normalized decisions. |

Expiry decisions use `{ item_id, scheduled_on, expected_item_fingerprint, include }`.
The first preview supplies the conflict token. Inclusion and exclusion are checked
against the fresh position/reference, original quantity/unit/MHD, compatible ingredient
and cooking date. No token grants household access or replaces a server stock proof.
Purchase decisions use `{ shopping_item_id, decision, quantity?, accept_surplus? }`;
recorded purchases forbid quantity/surplus fields. IDs, dates, decimal strings,
duplicates, unknown fields and acknowledgements are validated strictly.

`ProcurementPreview` contains target list ID/name, run/context revisions, timestamps,
saved decisions and `ProcurementPreviewResult`. Results contain the #76 calculation,
proposed create/update/remove/keep changes, final purchase lines, frozen purchased
generations, expiry options, explicit review
entries and required acknowledgement IDs. Unresolved purchases/surplus block confirmation;
each non-blocking review must still be individually acknowledged. Changing choices
creates a new stored preview and clears old acknowledgements.

`ShoppingListItem` adds `source`, nullable `runId`, `ingredientId`, `structuredQuantity`,
`purchaseGenerationId`, `runStatus` and `provenance`. Existing URLs, manual payloads and
fields retain their meanings; callers cannot directly write the new origin fields.
All responses/errors stay `private, no-store` with `Vary: Cookie`. Missing/foreign
resources return 404; malformed decisions 400; stale/conflicting state 409; operational
Pantry failures a generic local 503. Other unexpected errors remain generic 500.

## Persistence, grants and lifecycle

Planning v5, `add-procurement-previews-and-shopping-origin`, adds the preview table and
six shopping columns. Its checksum is
`bed01c063d1d440faab173ad708c23b8f9d416ce300224e3540e484a40c34d3d`.
Historical migration names, payloads and checksums stay unchanged. There is no new sequence.

`planning_procurement_previews` has a Core household FK, forced restrictive RLS and
composite household/run FK. `identity_id` is historical provenance checked against the
authenticated context, without an extra Core/domain access path. JSON copies preserve
historical meal/item IDs without live FKs, so receipts survive meal removal. Shopping
run/ingredient FKs are household-composite and RESTRICT; no Pantry FK exists.

The latest verifier checks all prior schemas, exact new columns/defaults/nullability,
numeric precision, validated origin/confirmation checks, FKs, index definitions/predicates,
RLS and the enabled exact invoker trigger/body. Historical verifiers allow only explicitly
declared additive columns/references; v5 requires them. The shared v1 backfill payload is
unchanged. Drift or missing role grants must fail before backend/domain access.

Core now verifies all four required table privileges (SELECT/INSERT/UPDATE/DELETE) for
the selected module before exposing its restricted executor. A partial SELECT-only
grant is insufficient. The existing explicit operator role-provisioning workflow grants
the new owning table; no request provisions grants or falls back to a privileged role.
Planning-only remains available without Pantry initialization/requests; generated rows
still have their Planning-owned lifecycle guards when Pantry is unavailable.

Ownership inventories include previews before runs in restrictive purge order. The
existing role provisioning, module inspect/purge, first-household upgrade and PostgreSQL
archive workflows derive their inventory from this list. Purge drops the owner tables;
it does not bypass the immutable row trigger with DELETE. Disable/reactivation preserves
all rows. Reinstall reattaches the owning trigger with its checked function definition.

## UI and verification limits

The optional native drawer names the target list, shows full-run dates, stock read time,
demands/allocations/shortages/origins, final rounding and purchase decisions.
The review explicitly lists proposed additions,
updates, removals and unchanged generated entries. Confirmation skips unchanged rows
and preserves their timestamps; an unchanged list also retains its timestamp. No preview
or confirm request occurs on mount. Local meal/run/link/list changes invalidate the
review; parent writes disable confirmation. Recipe-editor unlink propagates invalidation
without discarding its recipe draft. Expired/stale previews cannot be confirmed.

Closing preserves decisions and the household draft guard; discard is explicit. Pending
writes prevent closing. Errors focus the alert and preserve choices. A network/500
uncertainty offers an explicit retry of the identical confirmation body; 4xx conflicts
require a fresh preview. Household unmount aborts requests and ignores late responses.
Success refreshes both shopping lists and run metadata. Manual entries and generated
origins are visibly distinguished; generated amount/unit editors are disabled.

Verification uses Node 24.14.0 on 2026-10-19:

- `npm run check`: TypeScript and **685 tests in 63 files** passed.
- `npm run test:planning`: **145 tests in 11 files** passed.
- `npm run build`: production Next.js app and all three operator/maintenance CLIs passed.
- `npm run check:installer`: Bash syntax and ShellCheck checks passed.
- Chromium: **six combinations** (1280/390/320 CSS pixels, light/dark) passed explicit
  purchase/MHD review, a 50 g open-purchase result, confirmation, retained drafts,
  native Escape/Tab handling and overflow checks; mobile screenshots were inspected.
- All **105 relative documentation links/anchors** and `git diff --check` passed.
- `npm run test:postgres`: **337 tests in 28 files** passed on an isolated disposable
  PostgreSQL 16 database, including real archive restore with generated items and a
  confirmation receipt. The test container and its data were removed afterward.

New real PostgreSQL suites cover migration,
legacy backfill, exact drift, restricted grants/RLS, immutable records, concurrency,
replay/expiry, MHD decisions, checked purchases/surplus, lifecycle and atomic rollback.
Regular/UI/network tests cover exact calculations, strict payloads, fingerprinting,
both-module gating, captured context/CSRF, draft guarding and explicit retry.
Chromium component checks use synthetic data at 1280/390/320 CSS pixels in light/dark;
they do not establish real-Keycloak, physical Android/WebView, Safari or human acceptance.
Those were limits of the 2026-10-19 implementation checks. The subsequent isolated
browser/HTTP evidence, separately authorized local deployment and explicit 2026-10-25
user approval are recorded in [the #78 handover](planning-acceptance.md).
Physical devices and production operations remain separately identified checks.
