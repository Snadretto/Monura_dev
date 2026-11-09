# Recipes extraction: review and human acceptance (#94)

Date: 2026-11-09 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86)
· [Issue #94](https://github.com/Snadretto/Monura_dev/issues/94).

The branch `feat/recipes-module-extraction` separates recipe books and weekly meals
from Planning. Recipes is an independently selected fifth module. Planning retains
shopping lists, procurement runs and immutable shopping receipts; Pantry retains
physical stock. Core retains identity, household selection, grants and coordination.
See [current module boundaries](../module-backend-boundaries.md),
[technical evidence](recipes-module-acceptance.md) and the
[operator upgrade/rollback guide](recipes-module-operator.md).

## Implementation and review boundary

| Package | Commit | Delivered |
| --- | --- | --- |
| #87 | `c27b091` | Owner/transfer/coordination contract and isolated PostgreSQL proof |
| #88 | `6cfc1c0` | Recipes catalog/Core registration and explicit assignments |
| #89 | `b8aacac` | Offline Recipes v1 / Planning v7 handover and independent lifecycle |
| #90 | `2b5b0e5` | Owning APIs and exact guarded historical aliases |
| #91 | `f84f824` | Recipe book / Week plan, editors/imports and protected drafts |
| #92 | `c6758a1` | Authorized stable stock links and atomic shopping integration |
| #93 | `8e29a6e` | Integrated fresh/legacy startup, verified resume and real restore/browser acceptance |

The commit/PR and final #94 checks are recorded in Issue #94 and the draft review
request. Technical completion does not imply human acceptance, merge or deployment.
The user's 2026-10-25 approval concerned the earlier Planning release (#68/#78/#82),
and the later #79 approval concerned URL import. Neither approves this extraction.

The existing local Docker application and real household data remain unchanged.
This branch is not deployed or merged by this documentation task. Existing Planning
v6 data requires explicit reviewed offline transfer; ordinary startup never moves it.

## Follow-up ownership and scope

| Issue | Current owner / integration | Still open |
| --- | --- | --- |
| #69 | Umbrella for reviewed external sources and confirmed physical stock operations | #79 URL import is delivered; search and physical movements remain separate |
| #80 | Recipes, optional external-provider adapter | Provider/usage/attribution/limits/cost decision and optional search; no household stock is sent to the provider |
| #81 A: put away purchases | Planning + Pantry | Planning provides saved shopping provenance; Pantry owns actual stock entries, amounts/zones and booking history; Recipes is not required |
| #81 B: confirm cooking | Recipes + Pantry | Recipes provides the reviewed meal/snapshot; Pantry owns actual lot consumption; Planning is not required |
| #82 | Recipes owns the 50 templates and household copies | Separate culinary/content review of all 50 recipes; earlier functional approval is preserved |

#81's operations need their own explicit integration contract, stable operation IDs,
idempotent retries/corrections and recoverable partial failures. They are not part
of the extraction. Checking a shopping item, creating a run or confirming the
shopping review does not book physical stock. Names never establish stock identity.
No provider is selected, paid service booked or external-search implementation added
by #94. No original Betty Bossi text/images become Monura content through this work.

## Human acceptance protocol — pending

Use an explicitly approved instance of the new branch, or the isolated synthetic
workspace started by `npm run acceptance:serve`. The latter prints its own loopback
URL and private `fixture.json`; it creates no real accounts and never selects the
user's running database. Login details stay outside tracked files. `both` has A/B
and Empty access; `admin` can administer but has no implicit domain membership.

Record the tested commit, date, environment, browser/device, tester, results and any
blockers. A synthetic walkthrough does not establish preservation of the user's
actual data or a production restore. Test the following in the selected environment:

For the isolated workspace:

1. Read the private fixture for its URL and synthetic credentials. Sign in as
   `e2e-both`, select Household A, and create a shopping list in Planning. In
   Recipes, explicitly import a starter recipe, inspect its quantities and plan
   a meal. Start a procurement run for the chosen list, preview and confirm the
   shopping update, then inspect the result in Planning after reload.
2. Add Pantry stock/catalog entries if testing the stable-link flow. Select the
   intended ingredient link explicitly and inspect the resulting shortage. Confirm
   that the shopping flow itself leaves physical stock unchanged.
3. To test module combinations, sign in as `e2e-admin` in a separate browser
   context. Create appropriately named households with exactly the modules being
   tested and explicitly assign `e2e-both` as a member. Return to `e2e-both`,
   select each household and check navigation and permitted requests. Admin status
   alone does not grant domain access. Empty household is a zero-module fixture.
4. Record the results below and report any blockers. The temporary data may be
   discarded after review; none is copied into the existing Docker application.

| Check | Expected result | Human result |
| --- | --- | --- |
| Recipes-only household | Own Recipe book / Week plan; no Planning/Pantry controls or hidden requests | Pending |
| Recipe/editor | Create/edit, servings, notes, archive/restore; closed draft survives; switch/discard is explicit | Pending |
| Swiss starter choices | Explicit single/selected import, no overwrite/duplicates on repeat; no stock/list write | Pending; full culinary review remains #82 |
| Source import | Source/ingredient choices reviewed before save; private source rejected | Pending |
| Weekly meals | Plan/change/move/remove; frozen snapshot changes only on explicit reviewed refresh | Pending |
| Stable Pantry link | Explicit compatible catalog ID/UUID; names alone do not match; real stock remains unchanged | Pending |
| Complete shopping flow | Select target list and run, review actual stock/demand/shortage, explicitly confirm; manual/checked entries retained | Pending |
| Replay/reload | A saved shopping update does not duplicate on repeat; history remains visible in Planning | Pending |
| Drafts/household switch | Cancel preserves draft; confirmed discard cancels old work and never retargets data to B | Pending |
| Optional modules | Recipes + Pantry without Planning, Recipes + Planning without Pantry, and direct Pantry + Planning guidance behave independently | Pending |
| Layout/accessibility | Keyboard/focus/Escape, narrow screen and light/dark drawers remain usable | Pending; physical Android/WebView/Safari unverified |

Human sign-off must be explicit. Report the successful checks and any exceptions;
do not mark this table passed from automated tests. Until feedback is recorded,
Issue #94, its human criterion, Epic #86 and the draft PR remain open.

## Automated evidence and CI

#93's baseline (`8e29a6e`) passed 898 regular cases, 481 disposable PostgreSQL cases,
69 real browser/HTTP cases + 2 after full Monura/Keycloak DB/file/config restore,
14 component-browser cases, build/four CLIs, installer, 31 Compose selections and
both audits with zero known findings. This is dated local evidence, not human approval.

The #92 and #93 remote jobs each failed one mid-run `ECONNREFUSED` request to the
development acceptance server. Next 15's installed code automatically restarts a
development worker above 80% of its V8 heap limit; the observed timing is consistent
with that behavior, but the old CI jobs retained no server log to prove that cause.
#94 keeps all cases and zero retries, gives desktop/mobile separate app processes
against the same DB/realm, bounds the app heap at 4096 MiB and explicitly rejects
memory-restart/exit diagnostics. Full restore and fresh login remain required.
A local 3072 MiB trial reproduced the automatic restart during desktop acceptance;
that failed run is not counted as successful evidence. Reports also reject skipped,
flaky or unexpected primary cases instead of silently treating them as a full pass.

Final #94 command outcomes are recorded below; commit/PR and current remote CI
status are recorded in Issue #94. No SQL, owning migration, dependency or domain behavior is changed by the
handover/test-harness work. The full PostgreSQL baseline remains applicable; it is
not represented as a new local run merely because documentation changed.

### #94 verification record (2026-11-09)

| Check | Result |
| --- | --- |
| `npm run check` | TypeScript and 898 tests / 74 files passed |
| `npm run test:e2e` | 37 desktop + 32 mobile cases passed without memory-restart diagnostics; both real DBs, protected files and configuration restored; two fresh OIDC/browser cases passed without reseeding |
| `npm run build` | Production application and all four operator CLIs passed |
| Production and full npm audits | Both passed with zero findings |
| `node --check scripts/run-household-e2e.mjs` | Passed |
| Documentation | Relative file links resolve; operator image-preparation block passes `bash -n`; `git diff --check` passes |
| New remote CI | Triggered by the review push/PR; consult the actual run linked in Issue #94, not the old failed runs |
| Human acceptance / physical devices / actual-instance upgrade | Pending; no deployment or merge performed |

Private local command logs are in `data/issue-94-verification/`; real browser and
restore artifacts are kept separately under this run's private synthetic directory.
GitHub follow-ups #69/#80/#81/#82 were updated without closing their remaining scope.
