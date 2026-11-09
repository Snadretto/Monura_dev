# Recipes release: operator upgrade and rollback

Current guide for [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86).
Read the [review handover](recipes-module-review.md) and
[technical evidence](recipes-module-acceptance.md) before an installation change.
These instructions do not authorize deploying the user's existing instance.

## Select the applicable path

| Installation | Action |
| --- | --- |
| Fresh database | Explicitly select the desired modules; selected owners initialize independently at Recipes v1 / Planning v7 |
| Existing Planning v6, Recipes not requested | Ordinary update retains v6 and its data; shopping remains Planning-owned; old recipe URLs provide no Planning authorization fallback |
| Existing Planning v6, Recipes requested | Stop writers and perform the reviewed offline transfer below; enabling Recipes alone cannot transfer data |
| Prepared transfer without completion | Resume the original request/hash/backup or restore the matching full checkpoint; do not start the app |
| Completed transfer, app stopped | Use the separate verified `recipes-handover.sh resume` command |
| Already separated owners | Use normal disable/re-enable or the exact disabled-owner purge workflow; never re-run initial handover to reinstall one owner |

Core metadata stays v2. Existing module defaults and membership/household grants do
not expand merely because Recipes is available. Pantry references remain explicit
integer-ID/immutable-UUID pairs; Ei/Eier or other names never establish a new link.

## Prepare the old checkpoint and new operator image

1. Inspect `bash installation/status.sh`. Confirm the selected modules, active
   deployment directory and matching old source/image; retain the previous image/ref.
2. While that matching old version is still available, run
   `bash installation/backup.sh`. Retain its complete verified directory, both DB
   archives, protected-upload archive and original module selection. Keep an exact
   private configuration copy outside the tracked repository and outside the backup
   directory, protected with mode `0600`. Extra files inside a published backup
   break its strict restore inventory.
3. Stop all Monura replicas, workers and external writers for the maintenance
   window. Obtain the reviewed release source without starting it against existing
   data. The operator image must contain `scripts/recipes-handover.mjs`.

From the reviewed repository root, this preparation block uses the deployment's
actual installer-selected Compose files, environment and shared maintenance lock.
It stops the local app, keeps DB/identity services available and builds only its
operator/app image. External writers must already be stopped:

```bash
(
  set -Eeuo pipefail
  source installation/lib.sh
  load_runtime
  trap release_maintenance_lock EXIT
  acquire_maintenance_lock recipes-image-preparation
  load_runtime
  pending="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
  [[ -z "${pending}" ]] || die "Recover pending ${pending} maintenance first."
  compose stop monura
  compose up -d monura-db keycloak-db keycloak
  wait_for_service monura-db 180
  wait_for_service keycloak-db 180
  wait_for_service keycloak 240
  wait_for_keycloak_realm 240
  compose build monura
)
```

Do not replace an unresolved update/module/restore journal with a new operation.
Recover that operation using its recorded instructions or its matching pre-upgrade
restore first. Image preparation changes no household assignments or recipe schema.

## Review and apply ownership

Create `/private/recipes-handover.json` as a regular, non-symlink file with mode
`0600`. For an existing Planning source both owners are required:

```json
{
  "initialize": ["planning", "recipes"],
  "householdModuleChanges": [],
  "reason": "Reviewed Recipes ownership transfer; preserve all existing grants"
}
```

An empty change list preserves all household assignments, including disabled ones.
To grant Recipes to selected existing households, explicitly include entries such
as `{"householdId":"<existing UUID>","enableRecipes":true}` instead. This grants
no membership/admin privilege and does not enable Recipes globally.

```bash
bash installation/recipes-handover.sh plan /private/recipes-handover.json
bash installation/recipes-handover.sh apply /private/recipes-handover.json <reviewed-plan-sha256>
```

Review the exact plan: database/schema, source/target versions, every affected
household, table/content fingerprints, original ledgers and explicit choices.
Apply creates/verifies its own consistent full backup and private `0600` sidecar
`<backup-directory>.private-config.env`; retain both. It first commits the durable
preparation barrier, then transfers every source column, verifies an exact copy,
retires only the old owner and publishes both owner ledgers atomically. Inactive
and unassigned households, archives, snapshots, starter identities, links and
Planning purchase/receipt history are retained. No name-based merge or seed occurs.
Apply leaves Monura stopped even on success.

```bash
bash installation/recipes-handover.sh resume
bash installation/status.sh
```

Resume requires the completed/resuming deployment journal and the same configured
module selection. It rebuilds/verifies the integrated image, requires completed DB
ownership and valid installed owner schemas, checks restricted grants before app
start, then verifies health and enabled modules again. Failure keeps resumable state
and stops an app that has started but failed verification. Success clears only the
deployment journal and temporary pointers; original backups/private sidecar and the
append-only Core ownership journal remain.

If Recipes was not globally selected, enable it afterwards with
`bash installation/modules.sh enable recipes`. Assign Recipes to the intended
households through audited administration if the reviewed request preserved their
old assignments. Existing members then gain exactly the explicitly selected module.

## Interruption and independent lifecycle

| State/error | Recovery |
| --- | --- |
| Stale plan before preparation | Keep writers stopped and review a fresh plan; no source overwrite |
| Backup publication/configuration error | Follow `status.sh`; preserve its captured private configuration and any completed backup |
| Prepared/applying failure | Re-run the identical normalized request, plan hash and recorded backup; never replace the prepared backup or delete Core journal events |
| Source generation/collision/immutable-ledger mismatch | Use reviewed recovery/full restore; do not merge targets or edit ledger rows |
| Completed | Use `resume`; do not start an older image against v7 |
| Resuming failure | Correct the reported cause/configuration and repeat `resume`; do not substitute another maintenance operation |

Normal disable preserves schema/data. Generic purge needs the exact globally
disabled owner, a fresh verified backup and the target-bound confirmation from
`installation/modules.sh`. Recipes purge refuses active Planning runs in every
household, even with disabled assignments. Resolve those runs explicitly first.
Planning v7 purge removes only its four tables; Recipes purge removes only its seven.
Re-enable creates an empty schema at that owner without touching the other owner.
After a completed transfer, the original offline `lifecycle-plan`/`lifecycle-apply`
commands also retain their reviewed request/hash/backup requirements. Their staged
implementation details are retained in the [#89 checkpoint](recipes-module-handover.md).

## Restore the matching old checkpoint

Stop all writers before rollback. Restore returns **all module data** to the backup
time; account for later writes before choosing that checkpoint. Preserve the new
checkpoint for investigation if needed.

1. Select the previous program/ref/image that matches the verified pre-upgrade
   backup. Build/select that image without starting it against converted data.
2. Restore the matching private deployment configuration first, including original
   module selection and DB/Keycloak settings; preserve mode `0600`. This also lets
   an older installer parse its own module configuration correctly.
3. Run the matching `bash installation/restore.sh /private/backups/<complete-checkpoint>`.
   It validates the strict inventory/checksums before replacing both databases and
   protected uploads, restores the backed-up module set and verifies before traffic.
   Keep the original archives and separate private configuration copy/sidecar.
4. Check status, login, household grants and original source data. Resume normal
   writes only after that matching program/database/configuration is verified.

Do not combine an old image with converted tables, reset checksums/versions, restore
only one database or remove individual audit events to make startup pass. A failed
destructive restore leaves services stopped; correct the error and re-run the same
verified checkpoint. See [installer recovery](../../installation/README.md).
