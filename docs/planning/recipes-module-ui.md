# Owning Recipes UI (#91)

Current #80 addition: **Search Betty Bossi** in the Recipe book opens the URL-import
drawer with explicit search, linked conditions and in-app indexed results via
Brave. Selected URLs enter the existing preview/review flow without overwriting a
draft or saving automatically. Search failures stay isolated. See the
[access/configuration and UI contract](recipe-source-search.md). Live provider
verification and human acceptance remain distinct from synthetic browser checks.

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Current integration checkpoint (#92): [authorized stock/runs/shopping review](recipes-module-integrations.md)
is now connected through named extension slots and separate owning transactions.
The production gate/startup barrier remains until #93. This document retains the
preceding issue's dated implementation and verification record.

Checkpoint: 2026-11-09 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86)
· [Issue #91](https://github.com/Snadretto/Monura_dev/issues/91).

The root application now has a standalone Recipes entry, separate from Planning.
Its code is in `components/modules/recipes/`; the shared module host lazily loads it
only for an enabled, runtime-ready Recipes manifest. Home/navigation metadata already
registered in #88 now leads to this entry when runtime-ready.

**This remains a staged branch.** The code-controlled production rollout gate is
unchanged. A configured/assigned Recipes module is still absent from the effective
production manifest and cannot be mounted even with a forged client manifest. The
owning APIs and their historical aliases retain [#90's boundary](recipes-module-api.md).
There is no environment/query/header override. #92 reconnects the authorized optional
integrations; #93 verifies the integrated runtime and release. No deployment or automatic
data migration accompanies #91.

## Workspaces and request ownership

| Entry | Available UI | Requests after Core metadata |
| --- | --- | --- |
| Recipes | Recipe book initially; Week plan on first visit | `/api/recipes` and owning child routes only |
| Planning | Shopping lists, items and saved generated-item history | `/api/shopping-lists/**`, `/api/shopping-items/**` |
| Pantry guidance in Planning | Explicitly gated direct restock/expiry guidance | Pantry item reads/adjustments under `pantry-planning` |

Recipes moves the existing book, recipe/ingredient editor, 50 Swiss template chooser,
URL-import review, meal editor and weekly calendar into its own directory. It uses
the canonical #90 routes rather than the compatibility aliases. Pure quantity,
calendar, import DTO and recipe-draft helpers stay shared. Existing date/quantity
limits, decimal strings, manual-check notes and saved snapshot rules are unchanged.

Recipes-only needs no Planning shopping lists/runs or Pantry stock requests, even
when opening every editor/importer. The recipe book supports search, serving preview,
creation/editing, new reusable ingredients, explicit archive/restore and source links.
The Swiss chooser loads only on demand; no recipe is seeded automatically. URL preview
persists nothing and saving still requires explicit ingredient identities and review.
Weekly meals can be created, rescheduled, removed and explicitly refreshed after review.
Changing a recipe never silently replaces a meal's saved snapshot.

Planning no longer has Recipes/Week plan tabs. Generated shopping entries retain their
saved origins and protected structured quantity/unit controls without fetching current
Recipes data. Its direct Pantry restock guidance remains independently gated and its
failures remain local to that extension.

The former weekly planner mixed meal and procurement controls. Procurement run
creation/range/close/cancel controls are now in Planning's `procurement-runs.tsx`, with
their editor and direct component regression test retained. Stock-link/review and
shopping-preview components are also retained. None of these pending integrations is
mounted by #91's Recipes or Planning host: #92 must connect them through the separately
authorized owners. The core recipe editor no longer exposes the old uncoordinated
Pantry unlink action. Existing saved identity fields are preserved; no names or
quantities establish/remove a Pantry identity.

## Drafts, focus and request lifetime

- Both visited Recipes sections stay mounted while hidden. Closed recipe, Swiss,
  URL-import and meal drafts survive section changes, including keyboard tab navigation.
  The book notifies the visited week when its saved recipe data changes; this refreshes
  meal metadata without replacing stored snapshots or discarding a closed meal draft.
- The shared native `EditorDrawer` still supplies modal/inert semantics, focus entry,
  Tab containment, Escape, opener restoration, background scroll locking and explicit
  discard. Validation/conflict messages retain values; writes never retry automatically.
- Household changes keep the captured revision/CSRF client and existing write/draft
  guard. Module changes now use that same guard too, including launcher, Home/global
  actions and hash/back navigation. Pending writes block module exit. Cancelling draft
  disposal keeps the mounted module and restores its prior hash; consent unmounts it.
- Reads/mutations abort when their owner unmounts. Request completion paths still check
  cancellation before publishing. Tests exercise transports that ignore cancellation,
  so a late old-module/household response cannot enter the current workspace.
- Domain data and drafts never enter browser storage. Existing theme preference remains
  the only globally persisted visual state. Read/write failures stay in their owning
  editor/panel; the module error boundary leaves Home/navigation available.

## Automated proof and its limits

`npm run test:recipes` now includes the migrated book, import, starter and week UI
regressions as well as registration/API/operator tests. `tests/module-ui-network.test.tsx`
mounts the real captured household workspace with a test-only future-readiness catalog;
its strict transport rejects undeclared and cross-module requests. It covers the Recipes
launcher/host, module selections, confirmed/cancelled module and household switching,
pending writes, structured conflict retention, late responses and independent Planning
generated-item history. Production gate checks remain in a separate unmocked suite.

`npm run test:recipes:browser` builds an isolated browser component harness in ignored
`data/recipes-ui-e2e-*`, serves only its fixed assets on an ephemeral loopback port and
runs Chromium desktop/light and Pixel-5/mobile/dark scenarios. The bundle aliases only
test readiness and Next's lazy wrapper; it renders the actual household workspace,
module host, Recipes/Planning components, native drawers and unchanged production CSS.
API/session responses are explicit synthetic Playwright fixtures with captured revision/
CSRF assertions and a strict unexpected-request failure. It uses no DB, real accounts,
Keycloak, local installation, uploaded data or persistent application configuration.
The runner is also a CI step; traces/screenshots stay in ignored private artifacts.

Browser scenarios cover launcher navigation, recipe create/edit/scale/archive/restore,
Escape/focus/draft resumption, keyboard tabs, all 50 explicit Swiss choices, URL review,
meal snapshot review/refresh and move/remove across a year boundary, module/household
disposal and error isolation. They assert page/drawer viewport bounds and attach
desktop/light and mobile/dark screenshots. They do **not** prove a new integrated
Recipes release against Keycloak/PostgreSQL; that remains #92–#93. The separate full
`npm run test:e2e` still exercises real Keycloak/PostgreSQL and the actual production
Recipes gate. Physical Android/WebView, Safari and human acceptance remain separate.

No SQL, migration, service admission, lock, RLS or API contract changed in #91.
The preceding #90 real PostgreSQL evidence remains applicable; no database rerun is
claimed for this frontend-only change. Local Docker remains unchanged.


## Verification record (2026-11-09, Node 24.22.2)

- `npm run check`: TypeScript and **891 regular tests in 74 files** pass, including
  the retained installer, quantities, transport security, module boundaries and UI suites.
- `npm run test:recipes:browser`: **10 real browser component scenarios** pass across
  desktop/light and mobile/dark, with strict synthetic API fixtures. Final screenshots
  of both layouts were inspected; page/drawer viewport assertions pass.
- Full `npm run test:e2e`: **55 real Keycloak/PostgreSQL/browser/HTTP cases** pass,
  including production Recipes gate, independent shopping, session/CSRF and revocation.
- `npm run build`: production app and all four maintenance/operator CLIs pass.
- `npm run check:installer`: Bash and ShellCheck 0.10.0 pass. Fresh production and
  full npm audits both report **0 known vulnerabilities**. No dependency was changed.
- Changed Markdown links and `git diff --check` pass. No SQL, migrations, checksums,
  local application database, Docker release, merge or deployment changed.

The first sandboxed full check denied test-internal `spawnSync bash` with `EPERM`;
rerunning the same complete check with shell subprocess permission produced the
successful 891-case result above. No installer or test was weakened to bypass it.
