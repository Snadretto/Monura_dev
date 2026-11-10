# Recipes integrated runtime and technical acceptance (#93)

Checkpoint: 2026-11-09 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86)
· [Issue #93](https://github.com/Snadretto/Monura_dev/issues/93).

Subsequent closeout: PR #95 was merged and the separately requested local Docker
upgrade completed on 2026-11-09. The user explicitly accepted their functional tests
and authorized closing #94 / Epic #86 on 2026-11-10. See the
[final review record](recipes-module-review.md) for that approval, successful main CI
and the separate future shopping-list design work. Pending-acceptance/local-instance
statements below describe this dated #93 checkpoint, before those later operations.

Recipes is runtime-ready in the shared production catalog. Global configuration,
explicit household assignment, active membership, current session revision and the
owning schema remain independent requirements. Removing the development rollout
gate does not grant access, select a new module or transfer existing data. There is
no environment, request or browser override for ownership/admission. Legacy defaults
remain Pantry + Planning + Budget; fresh installer defaults remain the established
four modules, with Recipes requiring explicit selection.

## Initialization and existing installations

| Database state | Runtime behavior |
| --- | --- |
| Fresh, Recipes selected | Initialize only Recipes v1 and its seven owning tables; no Planning tables |
| Fresh, Planning selected | Replay the immutable v1–v6 intermediates and append v7 in one transaction; retain only four Planning tables; no Recipes tables |
| Fresh, both selected | Initialize each owning end schema under the shared maintenance lock order; no copied data or inferred household grants |
| Existing Planning v1–v6 or compatible unledgered legacy tables | Retain/verify the historical v6 contract; never retire or copy it through ordinary startup |
| Legacy Planning plus configured Recipes | Refuse Recipes initialization with an actionable offline-handover message; preserve source data and assignments |
| Prepared, incomplete handover | Keep the durable admission barrier; owning initialization and callbacks remain blocked; Recipes HTTP retains its private `404` contract |
| Completed handover | Verify the complete immutable owner ledgers and end schemas; admit Planning v7 / Recipes v1 without clearing the audit journal |
| Independently purged owner | Explicit re-enable initializes an empty owning schema; never restores from, removes or renames the other owner's data |

Fresh Planning initialization is atomic across all seven versions. An injected late
v7 failure rolls back every intermediate table and ledger row; retry reaches v7.
Unknown versions, changed checksums, incomplete completed-history claims, untracked
Recipes tables and schema/role drift fail closed. Original migration SQL, payloads,
names and checksums remain unchanged. The frozen `PLANNING_MIGRATIONS` registry is
still the historical v1–v6 input; `runtime-migrations.ts` names the owning end chain.

Fresh ownership is recorded by the actual owning migration ledgers, without inventing
a transfer event for an installation with no existing recipe source. Existing data
uses only the reviewed [offline handover](recipes-module-handover.md). It copies all
households, including inactive/unassigned ones, archived recipes, exact quantities,
stable Pantry identities, frozen meals, starter provenance and purchase histories.
It never derives access or identity links from names such as Ei/Eier.

## Reviewed handover and verified resume

Keep all Monura replicas/workers stopped and retain a complete verified backup and
the matching previous application revision/image before upgrading ownership. Obtain
the integrated release/operator image before invoking its commands. Never bypass a
pending unrelated maintenance operation or edit the durable database journal.

```bash
bash installation/recipes-handover.sh plan /private/recipes-handover.json
bash installation/recipes-handover.sh apply /private/recipes-handover.json <reviewed-sha256>
bash installation/recipes-handover.sh resume
```

The reviewed JSON, backup/configuration hashes, transfer/resume and original owner
choices retain #89's contract. Apply still leaves Monura stopped. The separate,
explicit `resume` operation accepts only a completed/resuming Recipes maintenance
journal and its unchanged configured module set. It rebuilds the current image,
starts/verifies PostgreSQL and Keycloak, and executes the actual bundled
`module-maintenance.mjs verify-recipes-release` while Monura is stopped. That check
requires completed durable ownership maintenance and verifies installed owners even
when globally disabled, then provisions/verifies the selected restricted role.

Only after that verification does resume start Monura, wait for health and verify
the enabled module databases again. A startup/post-start failure stops Monura and
preserves the `resuming` journal for the same command. A partial handover cannot
resume. Successful resume clears only the deployment maintenance journal and its
temporary backup pointers; original archives/private sidecar and append-only Core
ownership history remain. Additional modules are enabled explicitly afterwards.
Unrelated update/module-maintenance journals retain their existing recovery rules.

Rollback is a stopped-writer restore of both databases, protected uploads and the
backed-up private configuration with its matching previous application; never a
ledger reset or an old application against converted tables. Keep the pre-upgrade
backup/revision as well as the handover backup and protected configuration sidecar.

## Independently authorized module matrix

| Effective modules | Expected owning flow |
| --- | --- |
| Recipes | Recipe book, ingredient/editor/source/starter operations and Week plan; no Planning/Pantry requests |
| Planning | Lists, saved purchase origins and own run history; no live Recipes reads |
| Recipes + Pantry | Explicit immutable UUID/catalog-ID links and stock review; no Planning requests |
| Recipes + Planning | Meal/run range coordination and explicit target lists; no stock-free automatic purchase mode |
| Pantry + Planning | Retained direct restock/expiry guidance without Recipes |
| Recipes + Planning + Pantry | Live stock-aware preview, named target and explicit atomic confirmation |

All 31 nonempty global configurations have separate real-PostgreSQL initialization
checks and production Compose validation. Actual production-catalog HTTP and real
Keycloak/Chromium scenarios cover the six relevant combinations above, while shared
boundary/network tests retain the wider UI matrix. Canonical and all twelve old
recipe-route pairs retain exact handler identity and authenticated/unassigned HTTP
method inventories. No readiness/catalog mock remains in the integration harnesses.

The [#92 coordinator](recipes-module-integrations.md), owner proofs, exact arithmetic,
source/stock fingerprints, session revalidation, cancellation and one final Planning
list/run/receipt commit remain unchanged. Real PostgreSQL tests retain revocation,
concurrency, bounded waits, rollback, stale review and exact replay cases. The real
browser confirms a 100 g meal against 25 g explicitly linked stock creates exactly
75 g of shopping only after confirmation, and survives reload.

## Independent lifecycle and recovery evidence

Generic module maintenance now resolves the actual owning inventory: four Planning
tables at v7 and seven Recipes tables. It takes Core administration and deterministic
Planning/Recipes migration locks before the admission-barrier lock. It preserves
Core, assignments and the other owner, uses no CASCADE and requires the exact owner
to be globally disabled. Prepared transfer cannot be purged around. Recipes purge
refuses every active Planning run, including inactive households/disabled assignments;
resolve those runs explicitly first. Untracked Recipes schema cannot be mistaken
for an empty target.

Both purge/reinstall orders run against fresh real owning schemas after actual HTTP
stock linking, meal/run creation and confirmation. Exact snapshots prove preservation
of the other owner and Core; Recipes-first preserves checked purchase generations,
immutable receipts and saved provenance. Reinstall stays empty at its own owner.
Global and household disable/re-enable preserve archived records, snapshots, links
and history. The retained offline lifecycle also verifies transferred legacy data,
both directions, interrupted transfer, exact resume and historical drift contracts.

The full browser runner uses two real PostgreSQL databases: Monura and Keycloak.
After the primary desktop/mobile/HTTP cases, it stops both writers, creates custom
archives of both databases and a protected-upload archive/private configuration,
and records checksums plus canonical complete data hashes. It drops/recreates only
those task-owned databases, restores both archives and every protected file, compares
content/sequence hashes, verifies the actual bundled runtime CLI and restarts Keycloak
without realm re-import or reseeding. Fresh browser OIDC login then verifies original
Recipes UUIDs/Pantry links and the exact confirmed shopping history. Old preview
context cannot authorize a new post-restart session. All artifacts are private,
synthetic and disposable; the running local installation is never a test target.

This exercises the real database/archive/runtime/browser recovery path; installer
wrappers additionally have synthetic command/failure fixtures. It is not a claim
that a production deployment, its external writers, storage/TLS/reverse proxy or a
physical Android/WebView/Safari device has been recovered or accepted. Human approval,
merge handover and final documentation/follow-up ownership remain #94. Deployment
is a separate request. The user's local Docker application remains unchanged.

## Verification record (2026-11-09, Node 24.22.2)

- `npm run check`: TypeScript and **898 regular cases / 74 files** pass.
- Full `npm run test:postgres`: **481 cases / 37 files** pass on task-owned
  disposable PostgreSQL 16 (**880.39 seconds**). All 31 global combinations are
  independent bounded cases. Full owning/historical/RLS/lock/abort/restore suites,
  prepared-handover HTTP denial, both generic/offline lifecycle directions and
  the actual bundled release CLI pass; no readiness override or skipped DB proof.
- Full `npm run test:e2e`: **69 real Keycloak/PostgreSQL/Chromium/HTTP cases** pass
  (**7.1 minutes**), followed by the complete two-database/upload/private-config
  restore and **2 fresh OIDC/browser cases** (**24.0 seconds**). No realm re-import
  or reseeding occurs. Shopping-review screenshots for desktop/light and
  mobile/dark and the restored mobile book were inspected.
- `npm run test:recipes:browser`: **14 component-browser scenarios** pass on the
  actual production catalog with synthetic APIs (**38.5 seconds**).
- `npm run build`: production application and four maintenance/operator CLIs pass.
  `npm run check:installer`: Bash/ShellCheck 0.10.0 pass. All **31 production Compose
  configurations** validate with synthetic configuration. The final targeted
  installer/CLI run passes **13 cases**, including failure after app startup.
- Fresh production and full npm audits each report **0 known vulnerabilities**.
  Changed Markdown links and `git diff --check` pass. Dependencies and published
  migration payloads/checksums remain unchanged.

GitHub comparison found the previous #92 CI run failed one mobile Vehicles case on
an `ECONNREFUSED` GET to the acceptance server; its other 54 browser cases passed.
This is not recorded as a successful old run. The current full local #93 acceptance
above passes; the new commit gets a separate CI run. The CI job budget now allows
45 minutes for all 31 schemas and full real realm/database recovery; individual
case bounds and zero-retry policy remain explicit. A new CI result is reported
separately in the issue instead of inferred from local success.

Run builds and the Next development browser harness sequentially: both use the
repository's default `.next` output directory. Private evidence stays in ignored
`data/issue-93-verification/` and the test-run artifacts. The user's local application,
real databases, accounts and Docker data volumes were not modified. Human acceptance,
merge and deployment remain separate.
