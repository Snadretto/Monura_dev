# Household recipe book and editor (#73)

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

Planning now offers **Shopping lists** and **Recipes** through the shared keyboard
tabs. Shopping lists remain the initial view. Opening Recipes first loads the
household recipe book; opening an editor additionally loads reusable ingredients.
Both views stay mounted after their first use, preserving their own drafts when
switching tabs. No Pantry request or backend is required. Existing shopping actions
and the explicitly gated Pantry extension retain their original ownership.

## Recipe flow

The additional [URL import workflow (#79)](planning-recipe-url-import.md) reads
supported public Recipe JSON-LD into a separate editable draft, with explicit source
selection, ingredient identities, quantity/yield review and atomic confirmation.
Closing keeps this draft; it uses the same household lifetime and draft guard.

- Search by title or saved ingredient name and filter active, archived or all recipes.
  Search requests are debounced, cancelled when superseded and checked for late results.
- Select a recipe to read preparation, source and ordered ingredients. The servings
  preview uses the shared exact rational quantity helpers, rounds only the displayed
  amounts and never writes the recipe. An invalid serving count remains editable and
  replaces the preview with an error. Unmeasured ingredients show **Manual check**
  with their note, rather than a zero quantity.
- Create or edit through the shared native modal drawer. Reuse ingredients, create
  a reusable ingredient explicitly, add/reorder/remove rows, enter compatible units,
  preparation and an optional source URL. New ingredients are saved immediately,
  separately from the recipe; this is explained in the editor. The first empty row
  selects the newly created ingredient. A typed but uncreated ingredient name must
  be created or cleared before the recipe can be saved.
- Measured quantities and servings remain decimal strings with the #72 bounds.
  Unmeasured rows require a note. Switching a measured row to a note preserves its
  draft quantity for switching back. The UI restricts measured units to the selected
  ingredient's dimension; server validation remains authoritative.
- Saving updates the book and selects the saved recipe. Archive/restore requires
  confirmation and uses the captured recipe revision. Archiving hides it from the
  active filter; archived recipes remain readable, editable and restorable.

## Drafts, focus and isolation

Closing the drawer or pressing Escape keeps the draft in this mounted household;
**Resume recipe draft** reopens it. **Discard draft** requires confirmation. A draft
must be finished or discarded before editing/archiving another recipe. Drafts and
domain data never enter browser storage.

Save validation and HTTP failures preserve values. Revision conflicts use the
existing `planning_conflict` code and never retry automatically. Close the editor
to review/refresh saved recipes, then explicitly discard the old draft if replacing
it with the current version. A pending ingredient/recipe write disables editor
controls and closing; the household-bound client also prevents household selection
during writes. A confirmed server transaction cannot be undone by browser abort.

The native drawer moves focus inside, traps Tab, supports Escape and restores the
opener. Added rows receive focus; removing a row returns focus to Add ingredient row.
Validation errors receive focus only while the editor is open, preventing a
late focus change into a closed drawer. Inputs remain mounted while the editor is
closed so the household draft guard still detects changes. Structural row actions,
mode changes and ingredient creation explicitly mark the form as changed.

Household switching uses the existing confirmed draft-disposal flow and unmounts
all old recipe/list/editor state. Read and mutation controllers abort on unmount;
all result paths also check cancellation before publishing. Captured household
revision/CSRF headers and shared context-error handling are unchanged.

## Verification and limits

Verified on 2026-10-18 with Node 24.14.0:

- `npm run check`: TypeScript and all 583 non-PostgreSQL tests in 56 files passed.
- `npm run test:planning`: all 52 focused tests passed.
- Recipe/workspace/network/draft focused checks: all 49 tests passed. Coverage includes
  full create/search/edit/archive/restore, reusable ingredient creation, row ordering,
  exact preview, validation, retained drafts, retries, revision conflicts, superseded
  searches, cancelled saves and late results from adapters that ignore abort.
- The connected household network test additionally verifies cancelled and confirmed
  closed-draft disposal, A → B → A, captured context/CSRF headers and ignored late B
  recipe responses after returning to A. Planning-only fixtures reject undeclared
  cross-module requests.
- `npm run build`: production app and all three maintenance/operator CLIs passed.
- Chromium component/browser checks with synthetic in-memory responses passed at
  1280, 390 and 320 CSS pixels, each in light and dark appearance. They exercised
  scaling, arrow-key tabs, native drawer focus/Tab containment, invalid-input correction, Escape/resume, and absence
  of horizontal overflow. Desktop/mobile screenshots were inspected locally.

The browser checks use an isolated component harness, not a deployed application or
real Keycloak session. Physical Android/WebView, Safari and human acceptance remain
unverified; user acceptance is still outstanding. No deployment occurred.
No SQL, migration, lock, RLS or API behavior changed, so PostgreSQL tests were not
rerun; the [#72 database evidence](planning-recipes.md#verification) remains applicable.
[Meal planning and the run foundation](planning-meals.md) are implemented by #74;
[Pantry linking and stock review](planning-pantry-stock.md) are implemented by #75.
