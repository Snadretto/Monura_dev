# Monura production installation

This folder is a self-contained, guided deployment kit for one Monura production server. It starts
the complete application:

- Monura with any non-empty selection of the Pantry, Planning, Budget, Vehicles, and Recipes top-level modules
- PostgreSQL for Monura
- Keycloak for login
- PostgreSQL for Keycloak

The existing Nginx proxy remains responsible for public HTTPS access. The databases are never
published to the host or proxy network.

## Before starting

Read [the feature checkpoint](../docs/feature-checkpoint.md) before deployment. The household foundation and #64 user acceptance were completed and merged via PR #67.
Recipe planning is user-accepted for PR review; see [the #78 handover](../docs/planning-acceptance.md)
for current scope and upgrade checks. A production rollout remains a separate operation. Existing data
requires [explicit original-household confirmation](../docs/household-operations.md), including
legacy data in globally disabled modules.

[#81 confirmed stock bookings](../docs/planning/stock-booking-contract.md) add Pantry
v5 history tables. Use the existing reviewed backup/maintenance/upgrade flow; no
inventory reset or stock backfill is required. Purchase confirmation needs Planning
and Pantry, cooking confirmation needs Recipes and Pantry, and history/correction only
needs Pantry. This code checkpoint alone does not authorize a rollout.

You need:

1. SSH access to a Linux server.
2. Docker Engine with the `docker compose` command.
3. Git, OpenSSL, and `sha256sum` (normally provided by GNU coreutils).
4. Two public domains pointing to the server:
   - One for Monura, for example `monura.example.com`
   - One for login, for example `login.example.com`
5. Valid HTTPS certificates for both domains in the existing Nginx proxy.

Do not use an IP address or an HTTP-only address. Authentication cookies and passwords require
HTTPS.

## First installation

Connect to the server:

```bash
ssh YOUR_USER@YOUR_SERVER
```

Clone Monura and start the wizard:

```bash
git clone https://github.com/Snadretto/Monura_dev.git
cd Monura_dev
bash installation/install.sh
```

The wizard asks which modules to enable. For a repeatable first installation, pass the same
selection non-interactively; the remaining installation questions are still interactive:

```bash
bash installation/install.sh --modules planning
bash installation/install.sh --modules=pantry,budget
```

`--modules` is accepted only for a first installation. Manage an existing deployment with
`installation/modules.sh` instead.

If Docker requires administrator permission on this server, use:

```bash
sudo bash installation/install.sh
```

The wizard asks for:

- The Monura domain
- The Keycloak/login domain
- One or more enabled modules: Pantry, Planning, Budget, Vehicles, and/or Recipes
- The Docker base directory, defaulting to `/srv/docker`
- Whether Nginx runs on this host, another host, or in Docker
- The published bind address and ports when Nginx runs outside Docker
- The existing proxy container/network when Nginx runs in Docker
- A Keycloak administrator username
- One initial Monura application username and email address

Strong passwords are generated automatically. The initial Monura user must set a new password on the
first login.

The initial build can take several minutes. Do not close the SSH window while it runs.

## Generated files

The wizard asks for one Docker base directory. If you enter the default:

```text
/srv/docker
```

it creates this normal Docker Compose project directory:

```text
/srv/docker/compose/monura
```

It also creates `installation/.runtime/deployment.env` in the Git checkout. That file only points
the maintenance scripts to the compose project directory.

| File | Contents |
| --- | --- |
| `compose.yml` | The complete Monura Docker Compose project. |
| `.env` | Runtime configuration and database credentials needed for container restarts. Private, mode `0600`. |
| `deployment-info.txt` | Public URLs, domains, proxy targets, paths, and maintenance commands. No usernames or passwords. |
| `initial-credentials.txt` | Initial administrator and application credentials. Private, mode `0600`. |
| `nginx-monura.conf` | Generated only for host-installed Nginx. |
| `backups/` | Created by `backup.sh` when backups are made. |
| `maintenance-journal.env` | Present only while an interrupted or failed maintenance operation needs attention. Private, mode `0600`. |

You can inspect the deployment from that directory:

```bash
cd /srv/docker/compose/monura
docker compose ps
```

Save the credentials in a password manager. Do not email or commit `.env`,
`initial-credentials.txt`, or backup files.

## Module selection

The deployment stores its authoritative module selection as `MONURA_ENABLED_MODULES` in the private
Compose `.env` file and repeats the non-sensitive result in `deployment-info.txt`. The value is
always a canonical, non-empty comma-separated set in `pantry`, `planning`, `budget`, `vehicles`,
`recipes` order. All 31 non-empty subsets are accepted. Fresh interactive installations default to
the four established modules; Recipes requires explicit selection. These are the established
operational selections:

| Canonical value | Pantry/Planning integration |
| --- | --- |
| `pantry` | disabled |
| `planning` | disabled |
| `budget` | disabled |
| `vehicles` | disabled |
| `pantry,planning` | enabled |
| `pantry,budget` | disabled |
| `pantry,vehicles` | disabled |
| `planning,budget` | disabled |
| `planning,vehicles` | disabled |
| `budget,vehicles` | disabled |
| `pantry,planning,budget` | enabled |
| `pantry,planning,vehicles` | enabled |
| `pantry,budget,vehicles` | disabled |
| `planning,budget,vehicles` | disabled |
| `pantry,planning,budget,vehicles` | enabled |

Input is trimmed, lowercased, deduplicated, and reordered canonically. An empty selection, an empty
comma element, or an unknown module name is rejected. For compatibility, an older deployment whose
`.env` has no `MONURA_ENABLED_MODULES` line behaves as `pantry,planning,budget`; the next module
mutation or update persists that canonical value.

Recipes is runtime-ready through [#93's integrated release](../docs/planning/recipes-module-acceptance.md).
All 31 non-empty selections of the five modules are supported. The table above
lists the 15 selections without Recipes; Recipes alone and adding Recipes to each
listed selection supply the remaining 16 combinations. Optional integrations
still require every participating owner to be effective in the selected household.
`planning,recipes` selects both independent owners; configuration alone creates no
membership or household assignment. Fresh owners initialize Recipes v1 / Planning v7.
Existing Planning recipe data remains v6 until explicitly transferred; simply adding
Recipes refuses startup rather than promoting ownership or discarding old data.

### Recipes ownership handover and verified resume

Read the current [operator upgrade/rollback guide](../docs/planning/recipes-module-operator.md)
and [review handover](../docs/planning/recipes-module-review.md) before upgrading ownership.
The [#89 checkpoint](../docs/planning/recipes-module-handover.md) retains dated implementation evidence. Retain a verified pre-upgrade backup and matching old application
revision/image. With all application writers stopped and the integrated operator
image available, use the protected explicit request and reviewed hash:

```bash
bash installation/recipes-handover.sh plan /private/recipes-handover.json
bash installation/recipes-handover.sh apply /private/recipes-handover.json <reviewed-sha256>
bash installation/recipes-handover.sh resume
```

Apply keeps Monura stopped on success/failure and preserves the full backup/private
0600 configuration sidecar. Resume accepts only completed/resuming Recipes maintenance
with the recorded module selection. It rebuilds/verifies owning schemas and restricted
grants while Monura is stopped, starts/health-checks the app and verifies again. Failure
stops the app and preserves resumable state; success clears only deployment maintenance
state/temporary pointers. Never clear the append-only database ownership journal or
reset ledger rows. Enable additional modules explicitly after completing resume.
Unrelated pending maintenance retains its own recovery rules.

Generic disabled-owner purge/re-enable supports independent Recipes and Planning
lifecycle after separation. Planning v7 owns only four retained shopping/run/receipt
tables; Recipes owns its seven tables. Recipes purge requires active Planning runs
across every household to be explicitly resolved first. Checked purchase history and
receipts remain Planning-owned. The explicit offline `lifecycle-plan`/`lifecycle-apply`
commands remain available with verified backup/stopped-writer requirements.

### Optional vehicle invoice OCR

Vehicle invoice reviews work without an OCR engine by pasting recognized text. To extract protected
PDF/image uploads automatically, add `MONURA_VEHICLE_OCR_URL` to the deployment `.env`. The
self-hosted HTTP(S) endpoint receives multipart `file` and `document_type` fields and must return
JSON `{ "text": "...", "confidence": 0.9 }`. `MONURA_VEHICLE_OCR_TOKEN` adds a Bearer token and
`MONURA_VEHICLE_OCR_TIMEOUT_MS` defaults to `20000`. Recreate only the Monura app container after
changing these values. Recognition always produces a review draft; no event or cost is created
until a user explicitly confirms it.

The optional Pantry-owned projection inside Planning is recomputed after every selection change. It
is enabled only while both Pantry and Planning are enabled, independent of the order in which they
were enabled. Disabling either module removes the extension without deleting either module's data.

Core is permanent: the authenticated shell, login/session/module/health behavior, the migration
ledger, both PostgreSQL services, and Keycloak remain in every installation. They cannot be selected,
disabled, or purged. A Planning-only deployment provides shopping-list and item CRUD, but it does not
activate Pantry alert/expiry panels, standardized-item controls, inventory summaries, direct-restock
actions, Pantry browser requests, or Pantry schema initialization. Those features are Pantry-owned;
the Pantry-derived panels inside Planning are conditional integration UI, not part of standalone
Planning.

## Enable, disable, and re-enable modules

Inspect the configured modules, effective integration, and any pending maintenance journal:

```bash
bash installation/modules.sh list
bash installation/modules.sh list --json
```

The text form includes journal status. The JSON form emits only `enabledModuleIds` and active
`extensions` for automation.

Change one or several modules in one operation:

```bash
bash installation/modules.sh enable budget
bash installation/modules.sh disable pantry planning
bash installation/modules.sh enable pantry planning
```

`enable` also re-enables a previously disabled module. Enable and disable operations atomically
update the private `.env`, validate the resulting Compose configuration, and recreate only the
`monura` application container. They do not restart Keycloak or either database. Startup applies
any pending migrations for newly enabled modules before the command reports success.

There is no `remove` subcommand. In lifecycle discussions, removing a module means `disable`, which
is reversible and data-preserving. Only the separately confirmed `purge` operation deletes data.

Normal disablement is non-destructive: tables, migration history, IDs, and rows remain in PostgreSQL.
Re-enabling the module makes that data available again after applying any newer migrations. At least
one top-level module must remain enabled. Core authentication/health/session behavior and Keycloak
are not module targets and cannot be disabled.

These commands change global availability and never add household assignments. Effective access
also requires installation and an explicit household assignment. Reactivation preserves previous
assignments and uses the durable original owner for legacy backfills. Household administration
changes only that household and never drops shared tables.

`modules.sh` uses these exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Success, including an already-satisfied no-op. |
| `1` | Operational failure such as invalid deployment state, Docker/Compose, health, backup, or database verification failure. |
| `2` | Command usage error or invalid module argument. |
| `3` | Safety refusal, such as disabling the last module, purging an enabled module, a missing/mismatched automation confirmation, or cancelling the exact interactive confirmation. |

## Permanently purge one disabled module

Purge is a separate destructive operation. It is irreversible except by restoring a verified full
backup. Purge removes the selected module and its documents in **all households**, retaining
Core households, memberships, assignments, audit and other modules. It provides no household
deletion feature. Disable exactly the intended module first, verify that its normal data-preserving disabled
state is correct, and then run, for example:

```bash
bash installation/modules.sh disable planning
bash installation/modules.sh purge planning
```

The purge command first prints the allowlisted Planning-owned tables, whether each exists, its row
count, the module's applied migration versions, and a hash of that plan. If there is owned state to
remove, it then:

1. records the prior Monura app state and stops only the `monura` application container,
2. creates and verifies a fresh backup of both databases and protected uploads, temporarily
   pausing Keycloak and then restoring its prior state,
3. rebuilds and prints the final owned-data plan after that backup,
4. requires typing exactly `PURGE planning`,
5. rejects a changed/stale plan hash, then drops only Planning-owned tables in safe order and removes
   only Planning's migration-ledger rows, and
6. restores the previous Monura app running/stopped state.

Pantry and Budget work the same way. Purge accepts exactly one disabled top-level module; it cannot
target Core, Keycloak, all modules, or an enabled module. It never uses `CASCADE`. The Keycloak app is paused only for the consistent backup. Keycloak data, the Monura database
service and Docker volumes are not deleted; neither database service is stopped by purge.

For deliberate non-interactive automation, the target-bound safety flag must name the exact same
module:

```bash
bash installation/modules.sh purge planning --confirm-purge-module-data=planning
```

Without a terminal, omitting that flag is a safety error. The flag replaces only the typed
confirmation; planning, the fresh verified backup, plan-hash validation, and app recovery still run.

## Required lifecycle acceptance sequence

The end-to-end lifecycle can be checked with this exact progression. Create a Planning list before
step 3 so that step 5 also proves ordinary disable/re-enable data preservation.

| Step | Command | Expected enabled set | Integration |
| --- | --- | --- | --- |
| 1 | `bash installation/install.sh --modules planning` | `planning` | disabled |
| 2 | `bash installation/modules.sh enable budget` | `planning,budget` | disabled |
| 3 | `bash installation/modules.sh disable planning` | `budget` | disabled |
| 4 | `bash installation/modules.sh enable pantry` | `pantry,budget` | disabled |
| 5 | `bash installation/modules.sh enable planning` | `pantry,planning,budget` | enabled |

After every step, run `bash installation/modules.sh list` and `bash installation/status.sh`, then
sign in and confirm that only the expected navigation entries are available. At step 5, confirm that
the earlier Planning list is present and the Pantry/Planning extension is available.

Also verify both Pantry/Planning activation orders against a Planning list that already exists:

| Order | Commands | Expected result |
| --- | --- | --- |
| Planning first | Start with `planning`; enable `pantry`; disable `pantry` | The integration appears only in the middle step. The final set is `planning`, the list remains usable, and all Pantry UI/requests are absent. |
| Pantry first | Start with `pantry`; enable `planning`; disable `pantry` | The integration appears only in the middle step. The final set is `planning`, and Planning list/item CRUD remains usable without Pantry. |

Use `bash installation/modules.sh list --json` after each transition to verify the exact canonical
set and that `pantry-planning` is present only while both owners are enabled.

## Connect the existing Nginx proxy

The wizard does not replace or reconfigure the existing proxy. Open the generated
`deployment-info.txt` in the compose project directory for the exact values.

### Nginx Proxy Manager or another Docker proxy

Create two Proxy Hosts:

| Public domain | Forward scheme | Forward host | Forward port |
| --- | --- | --- | --- |
| Your Monura domain | `http` | `monura-production-app` | `8000` |
| Your login domain | `http` | `monura-production-keycloak` | `8080` |

For both hosts:

- Request or select a valid SSL certificate.
- Enable Force SSL.
- Enable HSTS with a one-year maximum age after HTTPS is working.
- Forward the original `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Port`
  headers. Nginx Proxy Manager normally does this automatically.
- Do not expose the database containers.

The wizard attaches Monura and Keycloak to the Docker network already used by the proxy.

### Nginx installed directly on the server or another host

When Nginx is installed directly on the Docker host, the installer can keep the Monura and Keycloak
ports bound to `127.0.0.1`.

When Nginx runs on another host, select the external-host option during installation. The installer
will publish the Monura and Keycloak ports on the selected bind address, for example `0.0.0.0`.
Configure the remote proxy to forward to the Docker host address and the ports shown in
`deployment-info.txt`.

Allow those published ports through the firewall only from the Nginx proxy host. Do not expose them
to the public internet.

For same-host Nginx, the generated `nginx-monura.conf` in the compose project directory contains
both proxy definitions.

Review how the existing Nginx installation manages site files and certificates before installing it.

A common Debian/Ubuntu layout is:

```bash
sudo cp /srv/docker/compose/monura/nginx-monura.conf /etc/nginx/conf.d/monura.conf
sudo nginx -t
sudo systemctl reload nginx
```

Then use the server's existing certificate process to enable HTTPS and forced HTTP-to-HTTPS
redirection for both domains. If the server uses Certbot with its Nginx integration, the usual
command is:

```bash
sudo certbot --nginx -d YOUR_MONURA_DOMAIN -d YOUR_LOGIN_DOMAIN
```

Do not attempt the first login until both URLs have valid HTTPS certificates.
Keep the generated HSTS and browser-hardening response headers when integrating the proxy blocks
into an existing Nginx configuration.

## Verify the installation

Run:

```bash
bash installation/status.sh
```

The status command compares the configured and running module sets, reports the effective
Pantry/Planning integration, prints any maintenance journal, and checks Monura and Keycloak from
inside the deployment. A configured/running mismatch or pending journal makes the command fail.

Then open the health URL shown in the generated `deployment-info.txt`. It must display:

```json
{"status":"ok"}
```

The initial user in `initial-credentials.txt` is a Keycloak account with no implicit Monura
admin or household access. Explicitly bootstrap the selected stable issuer/subject with the
[instance-admin operator CLI](../docs/instance-administration.md), then create households and
assign members. Keycloak administration credentials grant no Monura domain access. The installer
provisions the restricted `MONURA_HOUSEHOLD_DB_ROLE` before starting Monura.

Admins can create subsequent login accounts directly in Monura after the operator
enables the optional, dedicated account-creation service credential. See
[account creation setup](../docs/user-administration.md). This is separate from the
read-only directory credential; both are configured through private environment values
and server-side service accounts, without requiring routine Keycloak administration UI use.

## Update Monura

```bash
cd Monura_dev
bash installation/update.sh
```

The update script creates a database backup, fast-forwards the checked-out upstream branch, rebuilds the
application, and verifies Monura, Keycloak, and the enabled module databases. It holds the deployment
maintenance lock throughout the operation and preserves the exact canonical module selection across
the source pull and rebuild. Missing legacy configuration retains Pantry/Planning/Budget.
Legacy ownership (including disabled-only data/files) and restricted role grants must verify
before traffic starts. If ownership confirmation is missing, keep Monura stopped, follow
[upgrade-households.sh plan/apply](../docs/household-operations.md), then rerun update.
If an update is interrupted, fix the error shown in the maintenance journal
and run `installation/update.sh` again.

## Back up

Create a backup:

```bash
bash installation/backup.sh
```

Backups are stored under `/srv/docker/compose/monura/backups/<UTC timestamp>/`. They contain private
household and authentication data. Copy them to encrypted storage on another machine.

Backup pauses Monura and Keycloak for the whole database/file snapshot and restores only
previously running services. Private `backup-services.env` preserves their states across
uncatchable interruptions; rerun backup to recover them. Inherited maintenance locks and
parent journals are preserved. Restrict backup and deployment directories to operators.

A completed backup contains `monura.dump`, `keycloak.dump`, `monura-uploads.tar.gz`, `deployment-info.txt`,
`backup-manifest.env`, `SHA256SUMS`, and a `COMPLETE` marker. The manifest records the UTC creation
time, source revision, enabled module selection, reason, and operation ID. `backup.sh` writes into a
private partial directory, verifies both custom PostgreSQL archives with `pg_restore --list`, verifies
the protected upload archive with `tar`, creates
and strictly checks the SHA-256 manifest, and only then atomically publishes the completed directory.
A handled interrupt or failure removes its partial directory. Even after an uncatchable process or
host failure, an incomplete hidden partial directory has no `COMPLETE` marker and is never published
under a completed backup name. Disabled-module tables are still part of the full Monura database
dump.

For a daily backup at 03:15, open `crontab -e` and add one line using the absolute repository path:

```cron
15 3 * * * bash /absolute/path/Monura_dev/installation/backup.sh >> /absolute/path/monura-backup.log 2>&1
```

Periodically remove old backups only after confirming that another secure copy exists.

## Restore a backup

Restoring replaces all current Monura and Keycloak data:

```bash
bash installation/restore.sh /srv/docker/compose/monura/backups/YYYY-MM-DDTHH-MM-SSZ
```

The script requires typing `RESTORE` before it changes either database.

Before asking for confirmation or stopping services, restore verifies the allowed checksum entries,
all SHA-256 values, both PostgreSQL archive structures, the protected upload archive, and, for current-format backups, the manifest
and `COMPLETE` marker. It then replaces both databases, restores the module selection recorded in the
backup, restores the protected upload volume, starts the deployment, and verifies the module databases. A legacy backup without module
metadata defaults to the pre-Vehicles Pantry/Planning/Budget set.

If restore fails before either database is replaced, the previously running application services are
started again. If replacement has begun, Monura and Keycloak are deliberately left stopped so they
cannot serve partial state; fix the reported cause and rerun `restore.sh` with the same verified
backup directory.

## Maintenance lock, journal, and recovery

The install deployment/retry phase, module mutations, purge, update, backup, and restore are
serialized by a portable atomic-directory lock in the active Compose directory. Its owner metadata
includes a PID, owner token, operation, and start time. A dead owner's stale lock is reclaimed
automatically; a live owner is never displaced. Do not delete the lock while that PID is running. If
owner metadata is missing, first verify that no maintenance process is active, then remove only the
reported lock directory.

Operations that span several steps write `maintenance-journal.env` atomically. Inspect it with:

```bash
bash installation/status.sh
bash installation/modules.sh list
```

The journal reports the operation, stage, timestamps, previous/target module sets, prior app state
when relevant, and a specific recovery instruction. Do not delete it merely to make status green.
Use the matching recovery path:

- For an interrupted enable/disable, rerun the intended `modules.sh` command. It first resumes the
  pending target; if the target cannot become healthy, it restores the previous selection and
  recreates the app. A failed automatic rollback remains journaled; repair Docker/application startup
  and rerun the command.
- For an interrupted purge, rerun the same purge command. It first restores the app's prior
  running/stopped state, clears the interrupted attempt, and creates a new plan and fresh backup.
- For an interrupted install/retry or update, correct the error named by the journal and rerun that
  same script.
- A successful restore clears a pending maintenance journal. After a restore failure that began
  database replacement, keep the app services stopped and rerun the same verified backup as printed.

There are no automatic database down migrations. Rolling a module selection back preserves any
newly created module schema and data while disabling access to it. If older application code cannot
read a newer migration ledger, restore the verified pre-deployment backup instead of manually
editing the ledger or dropping tables.

## Troubleshooting module lifecycle

### Invalid module configuration

If `modules.sh`, `status.sh`, or Monura startup reports an invalid `MONURA_ENABLED_MODULES`, no module
change is applied. Open the private `.env` in the active Compose directory and set exactly one
non-empty canonical combination from the table above. Do not delete the deployment directory or its
volumes. Then run:

```bash
bash installation/modules.sh list
bash installation/status.sh
```

The setting is authoritative only in that deployment file; an environment value exported in the
calling shell does not override a missing or invalid stored value.

### Failed migration or module change

A module migration and its ledger row commit in one transaction. A failed version is therefore not
recorded as successful. Inspect `bash installation/status.sh` and the Monura container logs, repair
the reported database/schema or image problem, and rerun the same `modules.sh` command. If the target
cannot verify, the command restores the previous module selection and recreates the previous app;
an unsuccessful rollback remains in the maintenance journal with its exact recovery instruction.
Never hand-edit `monura_module_migrations` or drop module tables to make startup pass.

### Disabled direct URL or API

An unknown or disabled hash such as `/#budget` canonicalizes to `#home` and starts no disabled-module
browser request. The compatibility `/budget` page authenticates first and then returns Next.js 404
when Budget is disabled. An authenticated request to any disabled module API returns the generic
`404 {"error":"Not found."}` response without loading that module backend; an unauthenticated request
still returns 401 first. Re-enable the owning module instead of bypassing these guards.

### Update failure

`update.sh` refuses tracked local changes, backs up before pulling, and verifies that the configured
module set did not change across the fast-forward. Read the journal stage with `status.sh`, correct
the Git, Compose, or verification error, and rerun `bash installation/update.sh`. Do not clear the
journal or manually change the module setting merely to continue; the pre-update backup remains the
rollback point for an incompatible newer migration.

### Restore failure

A checksum, archive, or manifest failure occurs before confirmation and leaves running services
untouched. A failure after database replacement starts deliberately leaves Monura and Keycloak
stopped. Fix the reported cause and rerun `restore.sh` with the exact same verified backup directory
recorded in the journal. Do not combine dumps or metadata from different backups. A successful retry
restores both databases, the backed-up module set, disabled-module data, and normal service startup.

## Important production limits

- Monura currently stores web sessions in application memory. A restart signs everyone out.
- Run one Monura application container only; multiple replicas do not share sessions.
- Domain data belongs to a household. Only its explicit active members with effective module
  access may read it; instance administration alone grants no domain access.
- Changing either public domain after the first Keycloak import requires updating the Keycloak
  client configuration. Choose the final domains before installation.
- Only SSH (`22`) and Nginx (`80`/`443`) should be publicly reachable through the server firewall.
  If Nginx runs on another host, allow the Monura and Keycloak published ports only from that proxy
  host.
- Keep `/srv/docker/compose/monura/.env`, `initial-credentials.txt`, Docker volumes, and backups
  private.
