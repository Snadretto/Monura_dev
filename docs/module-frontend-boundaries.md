# Module frontend boundaries

The [household feature checkpoint](feature-checkpoint.md) connects the shell through
`HouseholdWorkspace`. Its validated household context owns the lifetime of every module;
see [household navigation](household-navigation.md).

Monura's authenticated page is a core shell. It owns the session summary, effective module
manifest, theme, launcher, top navigation, Home cards, and hash normalization. It does not load or
mutate Pantry, Planning, Budget, Vehicles or Recipes data.

## Component ownership

| Owner | Entry point | Browser requests |
| --- | --- | --- |
| Core context | `components/household-workspace.tsx` | `/api/session`, revision-bound `/api/modules`, `/api/households/select` |
| Core presentation | `components/monura-app.tsx` | None; receives the validated session, manifest and client |
| Pantry | `components/modules/pantry/pantry-app.tsx` | `/api/overview`, `/api/zones`, `/api/pantry-standard-items`, `/api/items/**` |
| Planning | `components/modules/planning/planning-app.tsx` | `/api/shopping-lists/**`, `/api/shopping-items/**` |
| Budget | `components/modules/budget/budget-app.tsx` | `/api/budget/**` |
| Recipes (entry implemented; production rollout blocked) | `components/modules/recipes/recipes-app.tsx` | `/api/recipes/**` only when runtime-ready; no mounted entry/requests under the current production gate |
| Vehicles | `components/modules/vehicles/vehicles-app.tsx` | `/api/vehicles/**` |
| Pantry-to-Planning extension | `components/modules/pantry/pantry-planning-extension.tsx` | `/api/items`, `/api/items/:id/adjust` |
| Recipes stock extension | Pantry-owned `planning-stock-extension.tsx` | Canonical Recipes stock/link integration; Recipes + Pantry required |
| Recipes run extension | Planning-owned `recipes-planning-extension.tsx`, `procurement-runs.tsx` | Shopping lists and run APIs; Recipes + Planning required |
| Recipes shopping review | Retained procurement extension in the Recipes week | Planning preview/confirm APIs; Recipes + Planning + Pantry required |

`components/modules/module-host.tsx` dynamically imports only the active enabled module. Disabled
modules are not mounted, and Home mounts no module entry. Changing the active hash unmounts the old
entry, so its loading, error, form, and mutation state cannot leak into another module.

The [Recipes registration checkpoint (#88)](planning/recipes-module-registration.md)
also filters rollout-blocked modules from navigation, hash normalization and mounting,
including a forged client manifest. Administration permits explicit Recipes assignment
and labels it **not available yet**; assignment does not lift the runtime gate. The
[#91 Recipes UI](planning/recipes-module-ui.md) implements its own lazy entry and
canonical Recipes requests. The production rollout remains blocked through the integrated
#92–#93 release. Functional UI tests use test-only readiness; the standalone real-browser
component harness uses synthetic APIs. The existing Keycloak/PostgreSQL browser suite
still checks the true production gate. Neither harness provides a runtime override.

Planning now mounts shopping lists and its direct Pantry guidance only. Stock links,
stock review, procurement runs and shopping review are mounted in the Recipes week
through [#92's named optional extensions](planning/recipes-module-integrations.md). Historical generated-item
provenance remains readable without fetching live Recipes data.

Each retained module accepts the same captured household API client. Vehicles provides it
to all subpanels and uses its binary method for document/event downloads; panel unmount aborts
requests and prevents late results from being published. Household switching unmounts the
whole shell, including all panels, drafts, extension state and error boundaries.
See [Vehicles households](vehicles-households.md).

The authenticated server page preflights household availability. Before mounting domain
components, the controller reads `/api/session` then `/api/modules` with that exact revision.
Both results are installed together; a failure keeps the workspace closed. Each selection
repeats this handoff using the server-confirmed new session. The static catalog is never treated as the enabled set. An
unknown or disabled hash resolves to `#home`; the historic `#alerts` and `#zones` aliases resolve to
Pantry only when Pantry is enabled.

## Standalone behavior

- Recipes opens **Recipe book** immediately and loads **Week plan** on first visit.
  Both visited sections stay mounted, preserving closed recipe/import/starter/meal drafts.
  Book/editor/import/starter/meal reads and writes use only the captured `/api/recipes`
  client. No shopping lists, procurement runs, Pantry stock or foreign loaders are needed.
  Search, scaling, archives, explicit ingredient choices and snapshot review retain their
  existing semantics. See [the owning UI checkpoint](planning/recipes-module-ui.md).
- Planning initially loads shopping lists and supports list/item create, read, edit,
  check/reopen and delete. Generated amounts remain protected and their saved origins
  are Planning-owned history. There are no Recipes/Week plan tabs or recipe requests.
  The direct `pantry-planning` extension is still independently gated and isolated.
- Pantry loads only inventory, overview, reusable catalog, and storage-zone data. Its mutations
  refresh only Pantry.
- Budget loads only when `#budget` is active and never requests Pantry or Planning APIs.
- Vehicles loads only when `#vehicles` is active and owns its fleet CRUD plus lazily opened
  fleet-wide costs/distance/attention summary and per-vehicle mileage with period averages, correction forms, fuel/charging, technical profiles, scheduled/itemized events, tires,
  protected documents, review-only invoice OCR, vignettes, and leased-vehicle contract requests.
- Loading and request failures are displayed inside the owning module. A render error is contained
  by the module error boundary so Home and navigation remain usable.

The Pantry-owned Planning extension is derived from the effective `pantry-planning` manifest entry,
which exists only when both Pantry and Planning are enabled. The extension independently reads
Pantry items and contributes restock and expiry guidance to the Planning host slot. Its direct
restock action still uses the Pantry-owned adjustment API. If the extension fails, shopping-list
CRUD remains available. With Pantry disabled, the extension is absent rather than rendered as an
empty or disabled placeholder.

Consequently, Planning-only has no Pantry alert/expiry panels, standardized-item controls, inventory
or reserve summaries, direct-restock actions, Pantry requests, or Pantry schema initialization.
This remains true after both supported transitions: Planning -> enable Pantry -> disable Pantry and
Pantry -> enable Planning -> disable Pantry. In either order, the integration exists only in the
middle state and Planning shopping-list data remains available afterward.

## Request matrix

The [stock-link](planning-pantry-stock.md) component now calls canonical Recipes
stock/link URLs only when `recipes-pantry` is effective. `recipes-planning` lazily
loads target lists and runs in the Recipes week. `recipes-procurement` mounts reviewed
shopping only for all three grants. Reads/previews/confirmation remain explicit;
Recipes + Planning never assumes zero stock or generates shopping without Pantry.
Operational errors stay in the owning extension, and list/run refresh keeps review
drafts/success receipts mounted. The direct Pantry/Planning guidance remains separate.

Module navigation, launcher/Home actions and hash changes use the household's shared
write/draft guard. Pending writes block exit; changed drafts require confirmation. A
cancelled hash change restores the previous hash and keeps the editor; consent unmounts
and aborts the previous entry. Household changes retain their stronger whole-workspace
lifetime. Late replies from adapters that ignore abort remain suppressed.

After the two core metadata requests, an active single-module workspace may issue only:

- Recipes-only: canonical Recipes requests.
- Pantry-only: Pantry requests.
- Planning-only: Planning requests.
- Budget-only: Budget requests.
- Vehicles-only: Vehicles requests.
- Pantry + Planning while Planning is active: Planning requests plus the explicit extension's
  Pantry item requests.

Browser component tests use a strict fetch router: every undeclared or cross-module request fails
the test. The tests also exercise Planning list/item CRUD, disabled hashes, extension restock,
extension failure isolation, and module-specific retry behavior.

## Compatibility and recovery

When `MONURA_ENABLED_MODULES` is absent, the manifest retains the pre-Vehicles three-module set. Existing CSS
class names, responsive layouts, same-origin links, and Budget export anchors remain unchanged for
the Android WebView shell.

The #91 frontend split contains no database or destructive operation. Restoring a prior
application image is safe only before handover preparation; after #89 preparation use
the matching [verified restore procedure](planning/recipes-module-handover.md). If the configured module set changes, recreate only the Monura
container and reload open browser/WebView sessions so they receive the new server manifest.

## Verification

Run:

```bash
npm run check
npm run test:recipes:browser
npm run build
```

For manual verification, deploy Pantry-only, Planning-only, Budget-only, Pantry + Planning, and then
Planning-only again against the same database. Confirm enabled navigation and hashes, inspect the
browser Network panel for cross-module requests, exercise Planning CRUD, use the extension restock
action, and verify that Planning data remains after Pantry is disabled.
