# Whole-run demand and stock allocation (#76)

Current acceptance (2026-10-25): the user approved the locally tested recipe-planning
functions for PR review. The dated implementation evidence below is retained; later
verification, upgrade guidance and remaining device/production checks are consolidated
in [the #78 handover](planning-acceptance.md).

`calculatePlanningDemand` in `lib/planning-demand.ts` implements RP-07 of
[Epic #68](https://github.com/Snadretto/Monura_dev/issues/68), following the
[RP-01 contract](planning/recipe-meal-planning-contract.md). It is synchronous pure
code using only the shared [quantity helpers](pantry-quantity-conversion.md) and local
calendar helpers. It performs no database, network, browser or filesystem operations.
It neither modifies its inputs nor books inventory, reserves stock or edits a list.

## Inputs and the server boundary

The function takes one active `ProcurementRun`, meals with their saved recipe snapshots,
current `PlanningIngredient` identities/links, and a `PlanningDemandStock` read
(`readAt`, `catalog`, `positions`) or `null`. Optional `PlanningExpiryApproval` entries
represent explicit, already checked position/date decisions. Public types live in
`lib/types.ts`. The raw object shape is not an authorization proof.

The caller must supply the **complete run**, not only the visible week, from consistent,
authorized Planning reads and the [authorized Pantry integration](planning-pantry-stock.md).
The [#77 orchestration](planning-procurement.md) reads meals for `run.startOn` through `run.endOn` using
the existing `fetchPlannedMeals`, read current ingredients, acquire the separate Pantry
snapshot, and revalidate the scope/run/ingredient revisions before publication. At
confirmation, reread and recalculate. The existing private stock proof remains a
server responsibility; sending this function a JSON object does not verify its origin.

Meals outside the inclusive run range are excluded. The function checks the active
state, 1–366-day period, 1000-meal limit, snapshot shape, 1–200 lines, servings, amounts,
unit dimensions and duplicate identities. Missing snapshot ingredients, partial links,
duplicate Pantry links/catalog identities/positions and duplicate recipe lines are
rejected rather than silently dropped or counted twice. A call cannot discover meals
omitted by its caller or authenticate household ownership.

No new API, database schema, role, migration, route or UI is introduced by #76.
Stored previews, browser acknowledgements, checked-purchase decisions, idempotent
confirmation and generated shopping positions are implemented separately by #77. The current single-date
`/api/planning/pantry-stock` review DTO remains unchanged; it is not a whole-run
allocation input. The calculation uses the original positions and each meal's date.

## Calculation and deterministic ordering

Each measured snapshot line is scaled by `targetServings / baseServings`, converted
to g, ml or pcs and summed by **ingredient ID**, never by name. Current ingredient names
label results; saved names, recipe versions, meal revisions, dates, notes and line IDs
remain in each source. Recipe edits cannot replace the supplied saved snapshot.

The shared rational arithmetic preserves exact fractions throughout aggregation,
allocation and subtraction. Recipe amounts/servings keep the #71 limits. Aggregate
demand and valid read stock per ingredient must fit 1,000,000,000,000 base units;
overflow rejects the calculation without a partial, clamped or rounded result.

Meals are ordered by cooking date, creation timestamp, then ID using locale-independent
string comparison. Their saved recipe-line order is preserved. Among usable stock
positions, earliest best-before comes first, then undated positions, with numeric
position ID breaking ties. Each position has one remaining budget for the entire run,
including multiple recipes, repeated ingredient lines and several weeks. Inputs in a
different array order produce the same allocation; saved line ordering remains semantic.

A link must find the exact numeric Pantry ID/UUID pair and compatible catalog unit.
Each linked position also needs a compatible unit and valid non-negative decimal
quantity. Minimum-stock targets are not part of the calculation. Free positions and
matching names cannot supply an ingredient. Invalid legacy quantities/units are retained
as review entries and copied position details, with no credit for the affected row.

Best-before equal to the cooking date and no date are usable. Earlier best-before
requires explicit position/date approval; invalid dates are never eligible. Approval
must match the current position ID, catalog ID/UUID, original quantity string, unit,
best-before and an affected cooking date in the run. Stale, duplicate or inapplicable
decisions reject the call. A decision for one date grants nothing for another date,
and approval never replenishes a position already allocated to an earlier meal.
Expiry reviews record whether the position/date was approved. These decisions do not
claim food safety or replace #77's preview-bound confirmation checks.

Only after total demand minus actually allocated stock is known does purchase rounding
occur: upward to 0.001 g/ml, or upward to a whole pcs. Exact shortage, display value,
rounded purchase and rounding extra are separate. Positive values below 0.001 display
as `<0.001`; unknown values remain `null`.

## Result and review states

The JSON-safe `PlanningDemandResult` contains schema version 1, run ID/revision/range,
stock read time, `stockUnavailable`, ingredients sorted by ID and stable review IDs.
Every quantity is `{ exact: { numerator, denominator }, display }` using strings.

| Ingredient field | Meaning |
| --- | --- |
| `totalDemand` | Exact sum of measured lines; `null` for note-only ingredients. Mixed measured/note rows keep the known subtotal plus an explicit `unquantified` review. |
| `readStock` | Sum of valid, compatible quantities for the exact linked item, including stock excluded by date. Invalid rows do not contribute to this explicitly partial valid subtotal. |
| `eligibleStock` | Valid stock eligible for at least one measured cooking date, including precisely approved exceptions. This is a pool size, not a promise that every remainder can serve a later date. |
| `allocatedStock` | Stock actually assigned across all measured sources, at most their demand. |
| `remainingStock`, `remainingEligibleStock` | Valid read/eligible pool minus actual allocation; excluded or unusable-for-later stock is not silently discarded. |
| `shortage`, `purchase`, `roundingExtra` | Exact measured shortfall, rounded candidate purchase, and the exact difference. Purchase is a calculation result, not a saved shopping position. |
| `sources` | Every measured or note line with meal/recipe/line provenance, scaled demand, allocation by position (including expiry approval) and exact remaining shortfall. |
| `positions`, `reviewIds` | Copied raw position details and read/eligible/allocated/remaining amounts; IDs into top-level reviews for ingredient, line or position/date. |

No link, a missing/replaced reference or incompatible catalog unit yields unknown
read/eligible pools and **full known demand as shortage**, with explicit `unmapped`,
`missing_reference` or `incompatible_unit`. Known linked inventory with no positions
has actual zero stock. Invalid individual rows use `invalid_stock_quantity`,
`incompatible_unit` or `invalid_best_before`; earlier dates use `expiry_review`.
`unquantified` lines remain manual checks with no fabricated amount or purchase.

A `null` stock read instead sets `stockUnavailable`, adds a blocking
`stock_unavailable` review and leaves allocations, shortages and purchases unknown.
Demand and provenance remain visible. The caller must prevent automatic confirmation;
an operational outage is never converted into an empty inventory or full automatic buy.

Review IDs identify a code/ingredient/meal/line/position/date tuple. They are stable
local references, not signed tokens; #77 must bind acknowledgements and decisions to
the stored preview and full current input fingerprints. There is no mutation of manual,
open generated or checked shopping entries in this calculation.

## Executable examples and verification

| Case | Exact result |
| --- | --- |
| 300 g / base 2 × target 4 plus 250 g in week two, stock 0.2 kg + 300 g | Demand 850 g, allocated 500 g, shortage/purchase 350 g. |
| Three recipes each 1 g / base 3 × target 1 | Demand/purchase 1 g, not 0.999 g. |
| One such third, no stock | Shortage 1/3 g, display 0.333 g, purchase 0.334 g, extra 1/1500 g. |
| Half a piece with 0.25 pcs stock | Shortage 0.25 pcs, purchase 1 pcs, extra 0.75 pcs. |
| 250 g demand, 500 g eligible stock | Allocate 250 g, leave 250 g; shortage/purchase zero. |
| 600 g on 19 Oct, 250 g on 27 Oct, stock 700 g with MHD 20 Oct | Without late-date approval: allocate 600 g, shortage 250 g. With approval: allocate 700 g, shortage 150 g. |

`tests/planning-demand.test.ts` covers these manually specified examples, several
zones/weeks, decimals and tiny positive fractions, notes, identity mismatch/reuse,
dimension isolation, malformed legacy rows, date approvals and changed fingerprints,
deterministic ordering, immutable inputs, JSON transport, maximum run sizes, overflow,
conservation of demand/stock, and a transitive runtime-import boundary with no I/O.

Verified on 2026-10-18 with Node 24.14.0:

- `npm test -- tests/planning-demand.test.ts`: all 46 new calculation tests passed.
- `npm run test:planning`: all 132 tests in nine files passed.
- `npm run check`: TypeScript and all 670 regular tests in 61 files passed.
- `npm run build`: production app and all three operator/maintenance CLI bundles passed.
- All 66 local documentation links/anchors and the Git whitespace check passed.

PostgreSQL reruns and browser/device checks are not required by this change: no SQL, migration, lock, RLS,
API or UI behavior is modified. The [#75 database/UI evidence](planning-pantry-stock.md#verification-and-remaining-work)
is retained; [#77's integration evidence](planning-procurement.md) is separate and human acceptance remains in #78. No application
data or deployment is used.
