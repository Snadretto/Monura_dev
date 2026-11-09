# Confirmed ingredient links and authorized Pantry snapshots (#75)

Current extraction checkpoint (#92): [authorized stock/run/shopping integrations](planning/recipes-module-integrations.md)
are connected under their own effective module combinations. Canonical stock/link routes
are Recipes-owned, source proofs and full fingerprints protect separate owner steps,
and final list/run/receipt writes stay atomic. Production rollout/startup remains gated
through #93; dated earlier release evidence below remains historical.

Current acceptance (2026-10-25): the user approved the locally tested recipe-planning
functions for PR review. The dated implementation evidence below is retained; later
verification, upgrade guidance and remaining device/production checks are consolidated
in [the #78 handover](planning-acceptance.md).

RP-06 connects the [recipe book](planning-recipes.md) and [meal plan](planning-meals.md)
to optional Pantry stock under the [RP-01 contract](planning/recipe-meal-planning-contract.md).
Names are never an identity match. A member explicitly links one Planning ingredient
to one reusable Pantry item using its numeric ID and stable UUID. Stock review is a
read, not a reservation, inventory booking or generated shopping item.

## Ownership, identity and lifecycle

Pantry v4, `add-stable-pantry-references`, adds `reference_id UUID NOT NULL DEFAULT
gen_random_uuid()` to `pantry_standard_items`. Existing rows receive identities once;
IDs, names, stock quantities/minimums, dates and associations remain unchanged.
The DTO adds `referenceId`. A unique index and a checked, security-invoker immutable
reference trigger protect the UUID. Renaming and compatible unit conversion retain
it. New items receive new UUIDs even after deletion/purge resets their numeric ID.
PostgreSQL archive restore preserves the backed-up identities.

No historical migration payload/checksum changes. The latest verifier checks all
prior Pantry columns/defaults, scoped indexes, composite FKs and forced RLS as well
as UUID generation, nullability/uniqueness, index predicates and the exact enabled
trigger/function contract. It rejects missing/weakened policies, references, defaults,
triggers or trigger bodies. Reinstallation reapplies the owning trigger definition.
There are no new tables/sequences or new role grants: existing owning table grants
cover the additive column. Startup/provisioning still verify the restricted role.

Planning uses its already migrated nullable `pantry_standard_item_id` /
`pantry_reference_id` pair. The existing household-scoped partial unique index permits
each Pantry reference to serve only one Planning ingredient, preventing duplicate
stock credit. No cross-module FK exists. Pantry purge leaves recipes, meals, ingredients
and their now-missing references intact. A reused numeric ID with another UUID remains
`missing_reference`; it is never silently repaired. Planning purge changes no stock.

## Separate authorization and transaction steps

`lib/server/integrations/pantry-planning.ts` orchestrates **outside** module callbacks.
Each step completes its own `withHouseholdApiTransaction` before starting another.
The original request, context revision and CSRF/Origin requirements remain unchanged.
Each admitted step compares the original household, identity and revision; it never
stores or transfers a `HouseholdContext` to the other owner or to a later transaction.

The Core boundary already reads/locks household module assignments. Its frozen context
now includes frozen `availableModuleIds` metadata derived from that same effective
installed/global/assigned intersection. This metadata grants no SQL authority: the
registered context's `moduleId` still permits exactly one owner's executor/RLS policy.
The integration requires both modules in **every** step, including final Planning
publication. Thus revoking Pantry after reading stock prevents the final Planning
step from publishing/writing with obsolete permission. Already admitted assignment
locks retain the existing commit-versus-revocation semantics.

Both effective grants are admitted before loading either backend. Then:

1. Planning reads owned ingredients/revisions (or the ingredient to be linked).
2. A separately admitted Pantry callback reads catalog identities and stock in one
   MVCC SQL statement. Its FULL JOIN includes linked items across zones and free-form
   items, including catalog items with no stock. All SQL remains Pantry-owned.
3. A fresh Planning callback revalidates scope/grants. Stock review also compares the
   complete ingredient read with the first step and rejects changes with 409. Linking
   takes the household mutation lock, active-run lock and ingredient lock, checks the
   expected revision, exact reference pair, compatible units and uniqueness, then saves
   the link and increases ingredient/run revisions atomically.

The stock reader returns a deeply frozen in-process object with a private WeakMap
provenance record bound to household, identity and session revision. JSON copies and
foreign/old-context objects are rejected. The browser receives a display DTO, not this
proof, and no API accepts claimed browser stock quantities. Future preview confirmation
must perform a new authorized read; neither the DTO nor an earlier read is a reservation.

Pantry may change after its read commits. A just-saved link can therefore subsequently
become unresolved, but every later read checks the pair again. This is the documented
snapshot boundary, not an atomic cross-module lock/reservation. No nested transaction,
privileged module query or Planning-context Pantry SQL exists.

## Stock review contract

`readPantryStock` reads legacy floating-point quantities as text, retaining non-finite
and unusual values for review without corrupting JSON. `buildPlanningStockSnapshot`
uses the shared exact quantity helpers for compatible g/kg, ml/l and pcs, sums across
zones and returns a base-unit display value plus an exact numerator/denominator.
Minimum quantities do not inflate or reduce stock. Free items and matching names do
not count toward any ingredient.

Review issues are explicit: `unmapped`, `missing_reference`, `incompatible_unit`,
`invalid_stock_quantity`, `invalid_best_before`, `expiry_review`, `unassigned`.
Missing/incompatible reference totals are unknown (`null`). Individual invalid rows
remain visible and are excluded from the explicitly labeled eligible total; aggregate
overflow is unknown rather than clamped. Legacy pack/free units are not guessed.
An MHD before the selected cooking date, or an invalid date, is excluded for separate
review. MHD equal to the date and no MHD are eligible. This makes no claim about
edibility. Confirmed expiry inclusion and allocation across meals belong to #76/#77.

Operational Pantry failures produce a generic local 503 with no assumed zero stock
or schema/credential leakage. Authentication, scope, CSRF and unavailable-module errors
retain 401/403/404/409 behavior and do not become operational errors.

## APIs and UI

| Route | Contract |
| --- | --- |
| `/api/planning/pantry-stock?scheduled_on=YYYY-MM-DD` | GET `{ snapshot }`; both effective modules required. Server date, read time, context revision, catalog, ingredient totals/positions/issues and unassigned items. |
| `/api/planning/ingredients/[id]/pantry-link` | PUT `{ expected_revision, standard_item_id, reference_id }` → `{ ingredient }`; both modules, exact fresh reference and compatible units required. |
| Same link route | DELETE `{ expected_revision }` → `{ ingredient }`; Planning only, even with Pantry absent/deleted/disabled. |

All responses/errors are `private, no-store` with `Vary: Cookie`. Unknown payload
fields (including browser quantities), invalid IDs/revisions and dates are rejected.
Foreign/missing ingredients return 404; stale, duplicate or unresolved/incompatible
links return `409 planning_conflict`. Successful no-op link/removal keeps revisions;
changed links increment ingredient and active run revisions together. SQL failures
roll back both. The initial/final scope checks also prevent reads after selection or
membership/module changes between transactions.

The optional **Ingredient stock links** area mounts in Week plan only when the
effective `pantry-planning` extension is present. It reads stock only after **Review
ingredient stock**, then supports choosing the review date, inspecting zone/MHD/free
rows, explicitly confirming a compatible Pantry item, and removing a link. Closing
keeps a draft; conflict preserves selection, with separate refresh/discard actions.
Pending saves disable closing; abort and late-response guards apply on week/household
changes. A successful link change refreshes the active run metadata. Render/operational
errors stay inside the optional extension; recipes, meals and shopping remain usable.

Planning-only mounts no stock area and sends no Pantry/stock requests. The recipe
editor can still remove an existing saved stock link using only the Planning DELETE
route, preserving recipe quantities and drafts. No domain data enters browser storage.

## Verification and remaining work

Verified with Node 24.14.0 on 2026-10-18:

- `npm run check`: TypeScript and all 624 regular tests in 60 files passed.
- `npm run test:pantry`: 59 passed; `npm run test:planning`: 86 passed.
- `npm run build`: production app and all three operator/maintenance bundles passed.
- `npm run test:postgres`: all 309 tests in 26 files passed. Real PostgreSQL verifies
  migration/backfill/restart, immutable identity and exact
  drift checks, duplicate races, scope/module revocation between steps, JSON-proof
  rejection, multi-zone/MHD/legacy review, rollback of link+run invalidation, Planning-only
  unlink, purge/reused ID and archive-restored UUIDs. Only explicitly created disposable
  databases are used.
- Chromium synthetic component checks passed at 1280, 390 and 320 CSS pixels in light
  and dark appearance: confirmed links, native focus/Tab/Escape, retained drafts,
  zone/MHD review and review-date changes, with no horizontal overflow. Screenshots
  were inspected. These checks do not replace real-Keycloak/device acceptance.

Human acceptance, physical Android/WebView and Safari remain unverified. No application
database or deployment was used. [#76 implements pure whole-run demand, allocation and shortages](planning-demand.md);
[#77 implements persisted previews, explicit review decisions and confirmed shopping-list synchronization](planning-procurement.md).
