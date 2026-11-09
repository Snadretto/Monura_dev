# Recipes ownership handover (#89)

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

[#90's owning API checkpoint](recipes-module-api.md) now implements the staged
Recipes services and aliases. The production gate remains closed; old recipe URLs
require Recipes even before handover. Planning-v6 references below describe the
retained pre-handover schema/runtime, not a fallback for those alias URLs.

This checkpoint implements the offline schema/data handover from the
[approved contract](recipes-module-contract.md). Recipes v1 owns seven canonical
`recipes_*` tables. Planning v7 retains shopping lists, positions, procurement runs
and immutable previews/confirmation receipts. No cross-module FK remains.

The runtime extraction is still gated. Existing installations continue using
Planning v6 until an operator explicitly prepares the handover. Preparation closes
Planning admission durably; this intermediate application must remain stopped after
handover until #90–#93 provide and verify the integrated runtime. No local instance
was migrated as part of this repository work.

## Owning schemas and immutable history

| Owner | End state | Initialization |
| --- | --- | --- |
| Core | Existing v2, unchanged | Existing Core initialization |
| Recipes | v1: ingredients, recipes, recipe ingredients, meals, meal ingredients, starter recipe identities and starter ingredient identities | New offline operator; no Planning schema required |
| Planning | v7: `shopping_lists`, `shopping_list_items`, `planning_procurement_runs`, `planning_procurement_previews` | Replay original v1–v6 then v7; no Recipes schema required for an empty fresh installation |

Recipes v1 is a separate frozen SQL payload, checksum
`1312c9f62eb8f2be01b85746d025abb87456edc16fa8bffb00896654d7047102`.
Planning v7 is a guarded end migration, checksum
`2b4533fa4ae4c90af83b4bf13ea5410742ffdf7fa9b0f18bea4925f6cb5ebe31`.
Published Core and Planning v1–v6 payloads, names, checksums and applied ledger rows
are unchanged, including application revisions and original timestamps.

The operator's `PLANNING_EXTRACTION_MIGRATIONS` appends v7. The existing runtime
registry deliberately remains at Planning v6 while the old services are present.
Normal initialization cannot promote itself to the new owner merely because tables
or configuration exist. It also refuses to recreate old schemas after preparation.
Recipes v1 is registered but the shared runtime gate prevents automatic initialization.
The staged operator is the sole entry for this intermediate ownership transition.

The new end verifiers compare complete versioned PostgreSQL catalog contracts:
column types/precision/nullability/defaults/collations, PK/UNIQUE/FK/CHECK definitions
and validation, indexes and predicates, all policies and forced RLS, and trigger
definitions/function bodies/security settings. Recipes retains recipe, quantity,
snapshot and starter constraints at the new owner. Planning retains shopping/run
constraints and the immutable-preview trigger. A missing retired table is no longer
mistaken for drift; its reappearance is drift in the Planning-v7 contract.

## Reviewed plan and atomic apply

The JSON request contains only explicit owners, household Recipes choices and a
reason. Empty household choices preserve every existing assignment:

```json
{
  "initialize": ["planning", "recipes"],
  "householdModuleChanges": [],
  "reason": "Reviewed Recipes ownership transfer; preserve current grants"
}
```

A choice has the shape `{"householdId":"<existing UUID>","enableRecipes":true}`
or an explicit `false`. It never grants membership, changes identity/admin flags,
reactivates a household, enables global configuration or infers rights from data.
Disabled and unassigned households' rows are transferred and remain inaccessible.

The plan includes database/schema, both source/target versions, canonical global
configuration, explicit target versions/choices, all affected households, every
source/target/retained table's existence/count/content SHA-256, original ledgers and
Core authorization/audit fingerprints. Hashes bind content, not just row counts.
Source/target schema and immutable history are verified before planning and apply.
Untracked/partial schemas, altered ledgers, missing prerequisites or populated target
collisions fail closed. No name matching, automatic merge or overwrite occurs.

Apply has two transactions under the existing Core administration lock. After its
admission, deterministic Planning/Recipes migration locks and exclusive table locks
use a five-second lock timeout:

1. Revalidate the reviewed plan and verified full backup. Exclusively lock Core audit,
   waiting for admitted Planning work to finish, then append the durable
   `operator.recipes-handover.prepared` event. Domain Planning admission reads this
   journal before acquiring authorization rows and holds its audit read lock until
   completion. New Planning callbacks and normal initializers now fail closed.
2. Recheck the same source generation. Initialize the required owning schemas, copy
   every column in dependency order and compare both directions with `EXCEPT ALL`.
   Only then remove the old ingredient FK and seven source tables without CASCADE,
   append both owning ledger rows, apply explicit audited module choices, provision
   and verify restricted grants, and append `operator.recipes-handover.completed`.
   All these changes commit together.

Preparation is intentionally durable across an SQL error/process interruption.
The transfer transaction rolls back its copy, DDL, grants, assignments, audit and
ledgers, leaving the original source available and application admission closed.
Resume requires the identical normalized request/hash/backup. Own preparation events
do not stale the plan. Completed identical replay reports `changed:false`.
Changed sources or contradictory journals require reviewed recovery/restore; never
erase the journal or reset a ledger to make the old runtime start.

Role provisioning resolves owning versions before `SET LOCAL ROLE`. Restricted
roles gain no Core-ledger access; unsafe inheritance, Core grants, ownership or RLS
still abort the transaction. This is privileged offline ownership maintenance, not
a domain context or a new HTTP endpoint.

Maintenance and the Planning-v7 retirement guard also set transaction-local
`row_security=off`, as `pg_dump` does.
This does **not** bypass RLS: it makes queries fail if policies would hide rows.
An insufficient operator therefore cannot mistake a filtered view for an empty
source and retire data it never copied. Normal household contexts retain RLS.

## Operator workflow and recovery

Use the shared installer lock/journal. Stop Monura **and every external replica or
worker** first. The wrapper verifies the Compose application is stopped; operators
remain responsible for writers outside that deployment. Protect the JSON with 0600.

```bash
bash installation/recipes-handover.sh plan /private/recipes-handover.json
bash installation/recipes-handover.sh apply /private/recipes-handover.json <reviewed-plan-sha256>
```

Plan makes no schema/data/grant changes. Apply invokes the existing consistent full
backup workflow, which pauses both Monura and Keycloak, verifies both PostgreSQL
custom archives and protected-upload tar, and publishes checksums/manifest/COMPLETE.
It also preserves the exact private Compose environment as a separate 0600 sidecar
`<backup-directory>.private-config.env`. The original current-format backup remains
compatible with `restore.sh`'s strict inventory. Store the directory and sidecar together.

The new CLI rechecks the complete five-file checksum inventory, completion marker,
format/revision/canonical module configuration, archive headers and private config.
Large archive hashing streams bytes. The journal records backup/configuration hashes
and matching source revision, never credentials or archive contents. Backup structure
is checked by the existing wrapper workflow; this CLI does not substitute for it.
Backup directories/configuration are mounted read-only into the operator container.

On an interrupted apply the wrapper reuses the recorded backup and sidecar. Monura
stays stopped on failure and success; Keycloak returns to its previous state. Its
completed maintenance journal blocks unrelated updates/module changes until the
integrated release supplies the runtime handover procedure. Do not manually clear it
to run this intermediate image against converted data.

For rollback, keep writers stopped, recover the sidecar to the private Compose `.env`,
use the existing verified restore workflow for **both databases and uploads**, and
rebuild/use the source revision recorded in the backup. Check environment permissions,
module selection and restricted grants before restarting that matching old program.
Do not combine an old program with the post-handover database or remove migration rows.
The existing runtime defaults remain unchanged; no Recipes enablement is inferred.

## Independent lifecycle

After completed handover, use the same offline wrapper with `lifecycle-plan` and
`lifecycle-apply`. The JSON explicitly selects the owner and operation:

```json
{"moduleId":"planning","operation":"purge","reason":"Reviewed independent Planning removal"}
```

`operation` is `purge` or `reinstall`; the only targets are `planning` and `recipes`.
Every apply requires the exact current plan, verified full backup/configuration and
stopped writers. Purge requires the exact module to be absent from **raw global
configuration**; a rollout-blocked module is not implicitly disabled.

Recipes purge rejects any active Planning run across all households. Resolve runs
explicitly through the admitted owning runtime before the maintenance window (or
after the integrated release); no automatic cancellation or receipt rewrite occurs.
Closed/cancelled Planning histories, external ingredient UUIDs, names, provenance,
checked generations and confirmation receipts survive Recipes purge/reinstallation.
Recipes reinstall creates an empty Recipes v1 and never touches Planning.

Planning purge removes only its four retained tables and its own module ledger.
Planning reinstall replays immutable v1–v6 intermediate tables in one transaction,
then v7 removes only those empty historical recipe tables. Existing Recipes rows and
ledger are never renamed, overwritten, copied backwards or removed. Core journal,
memberships, assignments and the other owner survive both directions. No CASCADE is
used. An interrupted lifecycle transaction rolls back; replan after a lost commit
response to inspect the already-applied outcome before retrying.

This staged lifecycle CLI complements the existing module installer. Generic pending
Recipes purge remains closed until the integrated runtime/lifecycle release; do not
use generic maintenance to bypass the owning handover protocol.

## Verification boundary

Real PostgreSQL tests cover all seven tables across active, disabled and unassigned
households; exact content/original ledger preservation; collision/stale-plan/backup
rejection; injected failure after copying and before final ledger commit; exact
resumption/replay; real relation-lock waiting; owner RLS and Core denial; both fresh
single-owner installations; both purge/reinstall directions; active-run protection;
and numeric/CHECK/FK/index/RLS/trigger drift at the correct owner.

The actual bundled new operator is exercised. Full restore acceptance uses real
`pg_dump`/`pg_restore` archives for the application schema and a separate synthetic
Keycloak-data schema, protected upload tar and private configuration. It then bundles
and runs the actual published pre-handover operator at `6cfc1c0`, verifying its old
schema/role contract after restore. CI fetches history for this exact compatibility
proof. This is a database/archive proof, not a production Keycloak realm/browser
recovery drill. Existing isolated browser acceptance separately verifies normal
pre-handover login and application flows.

Synthetic installer tests execute backup-before-apply, private config preservation,
interruption/resume with the same backup, read-only mounts and no automatic app
restart. Runtime/API/UI extraction and three-owner production coordination remain
#90–#93. Human acceptance and deployment remain separate.

Verification record (Node 24.22.2, 2026-11-09):

- TypeScript and 872 regular tests in 72 files pass.
- The complete PostgreSQL suite passes 403 cases in 34 files on disposable
  PostgreSQL 16. After the final RLS hardening, all 21 focused handover cases pass,
  including the filtered-operator and direct-retirement guard, transfer, restore
  and independent lifecycle. These runs cover 404 distinct database cases.
- The preserved 2026-11-08 browser result contains 55 successful desktop/mobile
  and HTTP tests, with zero failures, skips or flaky cases.
- Production app and all four operator CLIs build. Bash/ShellCheck 0.10.0 and
  all 31 production Compose selections pass using synthetic configuration.
- Fresh production and full dependency audits report zero known vulnerabilities.
- Relative documentation links and whitespace checks pass. No application
  database, running local release, merge or deployment was changed.
