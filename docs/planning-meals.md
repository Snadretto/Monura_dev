# Weekly meals, recipe snapshots and procurement runs (#74)

Current extraction checkpoint (#92): [authorized stock/run/shopping integrations](planning/recipes-module-integrations.md)
are connected under their own effective module combinations. Canonical stock/link routes
are Recipes-owned, source proofs and full fingerprints protect separate owner steps,
and final list/run/receipt writes stay atomic. Production rollout/startup remains gated
through #93; dated earlier release evidence below remains historical.

Extraction checkpoint (#91, 2026-11-09): the owning UI is now **Recipes → Recipe book**
and **Recipes → Week plan**, with canonical `/api/recipes` requests. Planning owns
shopping lists. The production Recipes gate remains closed through #92–#93; stock/run/
shopping integrations await #92. See [the current UI checkpoint](planning/recipes-module-ui.md).
Dated implementation and acceptance evidence below describes the earlier release.

Current acceptance (2026-10-25): the user approved the locally tested recipe-planning
functions for PR review. The dated implementation evidence below is retained; later
verification, upgrade guidance and remaining device/production checks are consolidated
in [the #78 handover](planning-acceptance.md).

Planning adds a lazily opened **Week plan** tab alongside Shopping lists and Recipes.
Members can plan several recipes on the same date, set target servings, move meals,
remove them, and explicitly replace their saved recipe version. Planning-only needs
no Pantry tables, backend or browser requests. This implements RP-05 of
[Epic #68](https://github.com/Snadretto/Monura_dev/issues/68), following the
[RP-01 contract](planning/recipe-meal-planning-contract.md).

## Calendar and snapshot behavior

`lib/planning-dates.ts` validates Gregorian `YYYY-MM-DD` dates from 1900-01-01 through
9999-12-31 and performs integer calendar arithmetic. There is no UTC-midnight parse,
millisecond day addition or DST adjustment. Weeks run Monday–Sunday, including year
boundaries; the last supported week ends at 9999-12-31. Today uses local date fields.
Reads and procurement ranges allow 1–366 inclusive calendar days. Meal ordering is
date, creation timestamp, UUID; more than one recipe per day is allowed.

Creating a meal copies the current recipe revision, title, base servings, preparation,
source URL and all ordered ingredient rows. The meal's date, target servings and own
revision are separate. Recipe edits, ingredient renames and recipe archiving leave
stored meals untouched. An archived recipe cannot be newly planned. Existing archived
snapshots remain readable, movable and scalable; restore the recipe before explicitly
refreshing its snapshot. Hard recipe deletion remains restricted by the meal reference.

The editor displays the saved ingredients scaled using exact rational helpers from
#71. Display rounding does not change saved quantities. Measured lines are checked
against the 1,000,000,000,000-base-unit bound before a meal is written. Unmeasured
ingredients remain visible manual checks with notes. Target servings are decimal
strings, 0.001–1000, with at most three decimals.

**Review current recipe** reads its latest version and displays its title, base
servings, scaled ingredients, preparation and source. **Use reviewed recipe version**
then requires confirmation and both expected meal/recipe revisions. A concurrent
change returns `409 planning_conflict`, preserves the draft and never retries
automatically. Unsaved date/serving changes must be saved before snapshot replacement.

Both new editors reuse the native drawer: focus containment/restoration, Escape,
retained closed drafts and explicit confirmed discard. Tabs keep their mounted state;
household switching confirms dirty drafts and then unmounts all old state. Pending
writes disable closing and the existing household client blocks selection while a
write is pending. Reads and writes abort on unmount; result paths additionally check
cancellation, including transports that ignore abort. No domain data enters storage.

## One household procurement run

The Week plan shows the active run, inclusive dates, target shopping list and revision.
Changing the visible week reads that same run. A partial unique index permits only
one active run per household, independently of application serialization. A run can
span multiple weeks and include at most 1000 meals in its range. The cap is checked
when creating/extending a run and adding/moving meals into it.

Run creation, range/list changes, close and cancel are explicit. Close requires
`inventory_reconciled: true`, with UI confirmation that physical stock has been
maintained separately or that the member consciously proceeds without reconciliation.
Cancel requires `remove_open_generated: true`. Terminal runs cannot be reopened or
edited. An active target list cannot be deleted; deleting a terminal run's old target
list atomically clears only the historical optional reference before ordinary deletion.

All recipe/ingredient/meal/run mutations and list deletion acquire the existing
household Planning advisory lock before row locks. Meal writes lock the active run
before the meal, and increase its revision if the previous **or** next meal date is
inside the run. Creation, portion changes, snapshot replacement, moving in/out and
removal therefore invalidate any preview's captured run revision atomically. Unrelated
recipe edits and meals outside the run leave that revision unchanged. Listing another
week never creates another run, stock allocation or inventory promise.

This issue establishes the run and revision boundary. [Stock integration](planning-pantry-stock.md)
is implemented by #75; [whole-run demand/allocation (#76)](planning-demand.md) is a pure
calculation over these saved snapshots and current links. [Stored previews and confirmed
shopping synchronization (#77)](planning-procurement.md) now use this locked boundary:
close requires no open generated items, cancel removes only open generated rows, and
target-list changes require no generated rows. Confirmation compares the captured run
revision and fresh fingerprints; it never claims a physical reservation.

## API and persistence

All routes admit `withHouseholdApiTransaction(request, "planning", …)` before loading
the backend. Services use the admitted restricted connection and forced RLS. All
success/error responses stay `private, no-store` with `Vary: Cookie`. IDs are UUIDs;
unknown and foreign valid record IDs return 404. Validators reject unknown fields,
client snapshots, household IDs and numeric JSON serving values. Invalid inputs return
400; stale revisions and active/terminal conflicts return tagged 409 responses.

| Route | Contract |
| --- | --- |
| `/api/planning/meals` | GET `?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ meals }`; POST `{ recipe_id, scheduled_on, target_servings }` → 201 `{ meal }`. |
| `/api/planning/meals/[id]` | GET `{ meal }`; PATCH `{ expected_revision, scheduled_on?, target_servings? }`; DELETE `{ expected_revision }` → `{ deleted: true }`. |
| `/api/planning/meals/[id]/refresh-recipe` | POST `{ expected_revision, expected_recipe_revision }` → `{ meal }` after explicit snapshot replacement. |
| `/api/planning/procurement-runs` | GET `{ runs, activeRunId }`; POST `{ start_on, end_on, shopping_list_id }` → 201 `{ run }`. |
| `/api/planning/procurement-runs/[id]` | PATCH `{ expected_revision, start_on?, end_on?, shopping_list_id? }` → `{ run }`, active only. |
| `/api/planning/procurement-runs/[id]/close` | POST `{ expected_revision, inventory_reconciled: true }` → `{ run }`. |
| `/api/planning/procurement-runs/[id]/cancel` | POST `{ expected_revision, remove_open_generated: true }` → `{ run }`. |

Meal DTOs contain `id`, `scheduledOn`, `targetServings`, `revision`, `recipeSnapshot`
(the #72 schema-version-1 snapshot shape), `createdAt` and `updatedAt`. Run DTOs contain
`id`, `startOn`, `endOn`, nullable `shoppingListId`, `status`, `revision` and timestamps.

Planning v4, `add-household-meal-planning`, appends three UUID-owned tables. Previous
migration names, payloads and checksums are unchanged:

- `planning_meals`: live composite household/recipe RESTRICT reference, SQL date,
  decimal target/base servings, saved recipe header/revision, own revision/timestamps.
- `planning_meal_ingredients`: own row UUID, composite household/meal CASCADE reference,
  composite household/ingredient/dimension RESTRICT reference, saved ingredient name,
  order, measured amount/unit or note. `recipe_ingredient_id` is a historical source
  row identifier with no live FK: replacing recipe rows cannot delete a snapshot.
- `planning_procurement_runs`: date range, nullable composite household/list RESTRICT
  reference, checked status, revision/timestamps. Active rows require a target list.

Schema verification delegates all historical checks, then verifies new columns,
defaults, primary keys, exact validated CHECKs/FKs, numeric precision, forced policies,
valid indexes and the exact active-run predicate. Purge order is shopping items, runs,
meal lines, meals, recipe lines, recipes, ingredients, shopping lists. Existing role
provisioning and backup inventory discover all these tables; UUID tables add no
sequences. Operators must migrate/provision new table grants before domain use; missing
grants fail closed. See [household operations](household-operations.md).

## Verification

Checks run with Node 24.14.0 on 2026-10-18:

- `npm run test:planning`: 76 focused tests passed.
- `npm run check`: TypeScript and all 611 non-PostgreSQL tests in 58 files passed.
- `npm run build`: production app and all three operator/maintenance CLI bundles passed.
- Connected household/network and week UI checks: all 38 tests passed. New PostgreSQL
  migration/lifecycle checks: all 13 passed.
- `npm run test:postgres`: all 283 tests in 24 files passed on an explicitly created
  disposable PostgreSQL 16, including the real archive round-trip. Test containers
  were removed after the run; no application database was used.
- All 70 relative documentation links in the affected documents and the staged Git
  whitespace check passed.
- PostgreSQL meal/recipe tests cover CRUD, deterministic snapshots, archived recipes,
  foreign IDs/RLS/composite keys, concurrent writes, active-run uniqueness, revision
  invalidation, cap enforcement and injected rollback before/after run invalidation.
  Migration tests cover v3 upgrades, immutable historical checksums, rollback/retry,
  restart, disable/reactivation, role grants, purge and exact catalog drift rejection.
- Strict UI fixtures cover lazy loading, several meals/day, move/remove, year boundaries,
  scaling, explicit snapshot review/replacement, draft preservation, conflicts/retries,
  shared runs across weeks and ignored late reads/writes. The connected household
  network test checks captured context/CSRF headers and confirmed closed-draft disposal.
- Chromium component-harness checks with synthetic in-memory responses passed at
  1280, 390 and 320 CSS pixels in light/dark, using America/Los_Angeles timezone.
  Arrow/End tabs, drawer focus/Tab/Escape, scaled amounts, retained drafts, date/year
  boundaries, shared run and horizontal overflow checks passed. Screenshots were inspected.

The browser harness is not a deployed/real-Keycloak acceptance run. Human acceptance,
physical Android/WebView and Safari remain unverified. No production data was used,
no application container was deployed, and test containers are removed after each run.
