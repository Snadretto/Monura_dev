# Recipes extraction: review and human acceptance (#94)

Updated: 2026-11-10 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86)
· [Issue #94](https://github.com/Snadretto/Monura_dev/issues/94).

The implementation from `feat/recipes-module-extraction` was merged through
[PR #95](https://github.com/Snadretto/Monura_dev/pull/95) on 2026-11-09 at `061c5bb`.
It separates recipe books and weekly meals from Planning. Recipes is an independently
selected fifth module. Planning retains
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
| #94 | `f5b73e9` | Operator/review documentation, follow-up ownership and browser-runner stabilization; final user acceptance recorded below |

The final documentation closeout PR is linked from Issue #94 / Epic #86. It records
the user's explicit 2026-11-10 functional approval and instruction to close both
issues. This is a new acceptance of the Recipes extraction, separate from the
earlier #68/#79 approvals. The implementation merge, requested local deployment,
automated results and human feedback each have their own evidence below.

After the original documentation handover, the user explicitly requested updating
the existing local Docker instance on 2026-11-09. Its pinned `f5b73e9` source tree
matches merge `061c5bb`. Both databases, protected uploads and private configuration
were backed up with writers stopped. The canonical operator performed the reviewed
Core v2 / Recipes v1 / Planning v7 transfer; complete data fingerprints, immutable
history and schema/restricted-role checks passed before and after startup. Existing
Recipes assignment and real login/API/desktop/mobile checks were subsequently
verified without domain writes. Recovery paths and account details remain private.
Existing Planning v6 installations still require that explicit offline transfer;
ordinary startup never moves their data. This closeout changes documentation only.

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

## Explicit human acceptance — 2026-11-10

The user reported: “Die Tests meiner Seite sind soweit okey” and explicitly
instructed closing Issue #94 and Epic #86. They also reported that the shopping-list
design was impractical and stated that this belongs to a separate future issue/order,
outside this extraction's scope. Functional acceptance is recorded with that explicit
scope boundary; the design concern is acknowledged and remains future work.

The user supplied a general functional approval, not an itemized device/test report.
The checklist below records the reviewed scope without inventing individual human
results. Physical Android/WebView/Safari verification and #82's all-recipe culinary
review retain their separate evidence requirements. The user will provide the new
shopping-list design issue/order; this closeout implements no redesign or new scope.

The user requested a separate documentation PR and will merge it themselves. Their
approval authorizes closing #94 / Epic #86 now; it does not authorize merging that
new PR or deploying another runtime update.

## Reusable acceptance walkthrough

Use an explicitly approved instance of the new branch, or the isolated synthetic
workspace started by `npm run acceptance:serve`. The latter prints its own loopback
URL and private `fixture.json`; it creates no real accounts and never selects the
user's running database. Login details stay outside tracked files. `both` has A/B
and Empty access; `admin` can administer but has no implicit domain membership.

For future verification, record the tested commit, date, environment, browser/device,
tester, results and any blockers. A synthetic walkthrough does not establish
preservation of actual data or a production restore. The retained review scope is:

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

| Check | Expected result |
| --- | --- |
| Recipes-only household | Own Recipe book / Week plan; no Planning/Pantry controls or hidden requests |
| Recipe/editor | Create/edit, servings, notes, archive/restore; closed draft survives; switch/discard is explicit |
| Swiss starter choices | Explicit single/selected import, no overwrite/duplicates on repeat; no stock/list write; culinary review remains #82 |
| Source import | Source/ingredient choices reviewed before save; private source rejected |
| Weekly meals | Plan/change/move/remove; frozen snapshot changes only on explicit reviewed refresh |
| Stable Pantry link | Explicit compatible catalog ID/UUID; names alone do not match; real stock remains unchanged |
| Complete shopping flow | Select target list and run, review actual stock/demand/shortage, explicitly confirm; manual/checked entries retained |
| Replay/reload | A saved shopping update does not duplicate on repeat; history remains visible in Planning |
| Drafts/household switch | Cancel preserves draft; confirmed discard cancels old work and never retargets data to B |
| Optional modules | Recipes + Pantry without Planning, Recipes + Planning without Pantry, and direct Pantry + Planning guidance behave independently |
| Layout/accessibility | Keyboard/focus/Escape, narrow screen and light/dark drawers remain usable; separate shopping-list design feedback is recorded above |

Human sign-off was received explicitly on 2026-11-10. The dated technical checks
below remain automated evidence; they are not the source of that user approval.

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

### #94 local verification record (2026-11-09)

| Check | Result |
| --- | --- |
| `npm run check` | TypeScript and 898 tests / 74 files passed |
| `npm run test:e2e` | 37 desktop + 32 mobile cases passed without memory-restart diagnostics; both real DBs, protected files and configuration restored; two fresh OIDC/browser cases passed without reseeding |
| `npm run build` | Production application and all four operator CLIs passed |
| Production and full npm audits | Both passed with zero findings |
| `node --check scripts/run-household-e2e.mjs` | Passed |
| Documentation | Relative file links resolve; operator image-preparation block passes `bash -n`; `git diff --check` passes |
| Remote CI at the original handover | Pending at that time; later verified result recorded below |
| Human acceptance / actual-instance upgrade at the original handover | Pending at that time; subsequent explicit user approval and requested local upgrade recorded above |

### Subsequent CI and documentation closeout

[Main CI run 42675809092](https://github.com/Snadretto/Monura_dev/actions/runs/42675809092)
passed on merge `061c5bb` (completed 2026-11-09). Its successful steps include regular
and PostgreSQL tests, both audits, installer/Compose validation, production build,
component-browser checks and full isolated browser/restore acceptance. Earlier failed
runs remain failed historical evidence: the PR attempt also encountered a disposable
PostgreSQL startup interruption before its browser cases. The successful main run is
recorded separately; it does not turn those earlier runs into passes.

The 2026-11-10 closeout changes Markdown documentation only. Relative links, the
updated acceptance/scope statements and `git diff --check` are verified for its PR.
No runtime, SQL, migration, dependency, UI or deployment change requires a new local
functional/build/PostgreSQL run for this documentation update. Its own remote CI
status remains visible on that PR.

Private local command logs are in `data/issue-94-verification/`; real browser and
restore artifacts are kept separately under this run's private synthetic directory.
GitHub follow-ups #69/#80/#81/#82 were updated without closing their remaining scope.
