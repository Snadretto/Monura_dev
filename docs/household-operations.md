# Household upgrade and operations

This is the #63 operator contract. Read [the checkpoint](feature-checkpoint.md) before
deployment. The household foundation and #55/#64 were accepted and merged via PR #67.
For the accepted recipe-planning release and its upgrade notes, see
[the #78 handover](planning-acceptance.md).
Repository implementation and synthetic tests do not authorize a production migration.

## Confirming an existing single-household installation

Use a maintenance window and an operator with access to the private deployment directory,
Docker and the database maintenance account. First obtain a verified full backup with both
Monura and Keycloak stopped as writers; retain it separately from later recovery backups.
Keep the original global module selection. Missing legacy configuration means
`pantry,planning,budget`, never Vehicles or a newly introduced module.

Build the new image while application traffic is stopped. `installation/update.sh` builds
and runs schema/role verification before starting Monura. With unassigned legacy rows it
deliberately stops at verification; retain its journal and keep Monura stopped. Do not
enable traffic using an older image against partly migrated data.

Create a private JSON file **outside the repository**, chmod `600`. The following is only a
synthetic shape; choose a new household UUID, the configured exact issuer and the exact
Keycloak `sub` of each explicitly approved identity, obtained through operator access:

```json
{
  "householdId": "11111111-1111-4111-8111-111111111111",
  "householdName": "Confirmed original household",
  "issuer": "https://auth.example.test/realms/monura",
  "adminSubject": "synthetic-admin-subject",
  "memberSubjects": ["synthetic-approved-member-subject"],
  "reason": "Reviewed original household ownership and access"
}
```

The administrator is a member **only if also listed in `memberSubjects`**. Empty membership
is permitted. No realm enumeration, first-login promotion, username/email matching or
automatic enrollment of later registrations occurs. An inactive selected identity must
be recovered separately, with explicit audited reactivation.

With the new image available and Monura stopped:

```bash
bash installation/upgrade-households.sh plan /private/original-household.json
bash installation/upgrade-households.sh apply /private/original-household.json <reviewed-plan-sha256>
```

Review the household, administrator, members, initial modules, all module row counts and
file fingerprints before copying the exact `planHash`. Plans contain private identity and
inventory information. Apply acquires the same maintenance lock, creates a verified full
backup, and rechecks the plan. Changed inventory, file bytes, identities or audit state
requires a fresh plan. Keep backups and the original configuration operator-only.

Core confirmation creates the household, exact selected identities/memberships, initial
module assignments, singleton legacy anchor and operator audit **in one transaction**.
It initially assigns only the previous globally enabled modules. Disabled module data and
files remain untouched; the persisted anchor still fixes their future owner to this
original household. Disabled modules receive neither migrations nor grants at this step.
No module receives a household assignment merely by being installed or globally enabled.

Apply then migrates/verifies all enabled modules and provisions/verifies the restricted
database role. It leaves Monura stopped. For an interrupted update, rerun
`installation/update.sh` to complete that operation's checks and release traffic; its
journal is preserved. A standalone upgrade clears only its own journal after successful
verification. Unknown pending operations must be recovered first.

Each migration version and ledger entry commits atomically. A later version may fail after
earlier versions committed. Repair the cause, review a new plan with the **same original
JSON**, and rerun apply. Confirmation is idempotent: it never regrants revoked membership,
reactivates identities/households, renames the household or copies a changed global module
set onto it. A different household/configuration is rejected. Use ordinary audited
administration for later changes. File-inventory errors occur before Core confirmation;
fix the file permission/unsupported entry without choosing a substitute owner. Flat legacy
documents keep their bytes and names and are reachable only through their migrated
household-bound metadata; they are not reassigned to whoever activates the module.

The pre-upgrade backup can be restored as a whole if recovery requires reverting data.
Its unassigned legacy data still requires explicit confirmation before current-schema
verification can pass. Never combine old Core, newer module tables and a different file
archive or Keycloak dump.

## New installations and database role

Fresh schema migrations create no household or domain rows. The installer supplies
`MONURA_HOUSEHOLD_DB_ROLE=monura_household` through the shared Compose overlay, including
older generated deployment files. A private deployment `.env` may select a different
lowercase PostgreSQL identifier. The operator verification CLI
`node scripts/module-maintenance.mjs verify` migrates only globally enabled modules and
creates/grants the role under an advisory lock. It requires role-creation/grant privileges.

The role is NOLOGIN, cannot bypass RLS, create databases/roles or replicate, and may not
inherit another role, own tables, create schema objects or access Core. Only enabled
converted modules' allowlisted tables receive DML; their owned sequences receive USAGE.
No default privilege grants expose future/unconverted tables. Unsafe existing roles,
PUBLIC privileges or schema/policy drift abort verification; investigate and explicitly
repair the offending grants rather than loosening the boundary. Restore archives exclude
roles/ACLs, so verification recreates the restricted role/grants before application start.
Production startup independently verifies the effective boundary without provisioning it.
Request handlers never create roles or fall back to the maintenance login.

For local Compose, build the image and run the same verification CLI with
`docker compose run --rm --no-deps monura node scripts/module-maintenance.mjs verify`
before starting the app. For a fresh installation, bootstrap the exact first admin with
the [instance-admin CLI](instance-administration.md), then explicitly create households
and assign members through administration. Alternatively, the reviewed first-household
operator procedure above can confirm an empty registry. Creating household B never copies
A's domain data or modules; only the explicit selection and owning module's deliberate
household-local initialization apply. Schema migration remains installation-wide.

## Lifecycle and backup scope

| Operation | Scope and retained state |
| --- | --- |
| Install a module | Makes code available; grants no household assignment. |
| Globally enable/re-enable | Migrates/verifies that module and role grants; existing household assignments remain unchanged. Disabled legacy rows backfill to the durable original anchor. |
| Change household modules | Audited metadata change for that household only; other households and all shared tables/data remain. |
| Globally disable | Stops access/jobs for every household; keeps assignments, schema, data and files. |
| Full backup/restore | All Core, all module tables (including disabled), stable identities/memberships, Keycloak and protected files from one maintenance window. |
| Purge a disabled module | Permanently removes that module's tables, ledger entries and documents in **all households**. Core assignments/audit and other modules remain. |

Purge requires the exact disabled owner, fresh verified full backup, current hash and exact
module-bound confirmation. Its plan includes `scope: "all-households"`; the console names
that scope before confirmation. This provides no household deletion or per-household purge.

Backup pauses both application writers until both PostgreSQL dumps and the upload archive
are complete. A private `backup-services.env` records their prior running states before
stop, including when backup inherits another operation's lock/journal. Handled failure
restores only previously running services; after an uncatchable interruption, rerun backup
to repeat the snapshot and restore those recorded states. Keep a pending update stopped.
Checksums, archive verification and `COMPLETE` govern publication. Backups and recovery
files are private and must never be served by the app or checked into Git.

Restore verifies archives first, stops both writers, replaces both databases and files,
restores the global selection, then re-verifies enabled schemas and role grants before
start. Failure after replacement leaves traffic stopped for explicit retry. Keep the
original issuer/realm and stable subjects from the Keycloak backup; changed display names
never remap memberships. Missing installed modules keep their stored assignments unusable:
the effective manifest is installed ∩ globally enabled ∩ household assigned. Do not grant
a replacement module or delete remembered assignments. A selectively packaged image must
supply its actual installed registry; the current image bundles all four modules.

## Background operations, caches and Portfolio planning

Background work must carry its own explicit household, authenticated/approved principal
and module context, rechecking current membership, household activation and effective
module assignment at execution. Use `withHouseholdTransaction` and context-bound helpers;
never use the browser's last selection, a process-global current user or a maintenance
connection for domain work. Missing/inactive ownership denies work **before** provider
requests. Cache/job keys must include household and module; access/revision changes must
invalidate or reauthorize work before reuse. A future service principal needs an explicit
authorization contract, not implicit instance-admin domain access.

The current Portfolio plan #48–#54 was read on 2026-10-10. It predates this completed
household boundary; its personal-depot proposal is still an additional decision in #49.
The following local handover applies without changing those GitHub issues:

| Portfolio issue | Required household contract |
| --- | --- |
| #48/#49 | Household ownership is mandatory. Additional personal depot visibility requires separate explicit approval and never replaces membership/module authorization. |
| #50 | Portfolio routes, SQL, files and jobs use the same context/RLS/composite ownership boundary. Append its owning migrations and a new Core module-ID migration; preserve historical checksums and legacy three-module defaults. No automatic household grants. |
| #51 | Depots, positions, transactions, corrections and nested IDs carry household ownership; optional personal owner uses stable issuer/subject inside that boundary. Keep Portfolio decimal/currency rules independent of Budget. |
| #52 | Provider calls require checked household/module context. Household-linked histories/cache entries cannot cross households; send only approved symbols/ranges, never identities or holdings. Data-rights/region decisions remain #49 gates. |
| #53 | Valuations, histories and invalidations stay scoped to their household/depot source. No shared global portfolio or cross-household aggregate fallback. |
| #54 | Add A/B and same-user multi-household checks to UI/API/jobs/lifecycle acceptance, plus any approved personal-depot checks. |

Updating other GitHub issues requires separate user approval and a fresh read of their state.
Portfolio implementation and its pending product/data decisions are outside #63.

## Verification and handover

`postgres-household-upgrade` exercises original enabled/disabled module data and document
bytes, explicit identity access, empty B, restart, interrupted migrations, failed auditing,
changed files, unsafe roles, separate disablement and scoped purge. With
`MONURA_TEST_POSTGRES_TOOLS_CONTAINER` set to the disposable PostgreSQL service container,
it additionally performs real custom-archive dump/restore and a tar document restore,
recreates the role and checks stable identities and differing household module sets.
CI supplies that container ID. Without it, that one archive test is explicitly skipped;
the other real PostgreSQL cases still run with the disposable database URL.

Installer tests execute synthetic Docker/Git workflows, including failure recovery and
backup writer quiescence. They do not exercise a deployed Keycloak login or production
service interruption. Run full checks, PostgreSQL, ShellCheck, Compose validation and the
production build before handover. The original operator handover preceded #64. Household user acceptance and its limits
are now recorded in [household acceptance](household-acceptance.md); later Planning
approval is in [#78](planning-acceptance.md). Real production interruption/restore
and physical device checks remain separate from synthetic operations tests.
