#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

require_command docker
require_command git
load_runtime

if [[ -n "$(git -C "${PROJECT_DIR}" status --porcelain --untracked-files=no)" ]]; then
  die "Tracked project files have local changes. Commit or discard them before updating."
fi

trap release_maintenance_lock EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
acquire_maintenance_lock update
load_runtime
configured_modules="${MONURA_ENABLED_MODULES}"
pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
[[ -z "${pending_operation}" || "${pending_operation}" == "update" ]] || \
  die "Pending ${pending_operation} maintenance must be recovered before updating."
if [[ -n "$(git -C "${PROJECT_DIR}" status --porcelain --untracked-files=no)" ]]; then
  die "Tracked project files changed while waiting for the maintenance lock."
fi
persist_enabled_modules "${configured_modules}"
update_deployment_info
write_maintenance_journal \
  update backing-up \
  "Resolve the backup error, then run installation/update.sh again." \
  "${configured_modules}" "${configured_modules}"

printf 'Creating a database backup before updating...\n'
bash "${INSTALLATION_DIR}/backup.sh"

write_maintenance_journal \
  update pulling-source \
  "Resolve the Git error, then run installation/update.sh again." \
  "${configured_modules}" "${configured_modules}"
printf '\nDownloading the latest Monura source...\n'
git -C "${PROJECT_DIR}" pull --ff-only

# Reload helpers from the newly pulled revision while retaining this process's portable lock.
maintenance_lock_owned="${MAINTENANCE_LOCK_OWNED}"
maintenance_lock_owner_token="${MAINTENANCE_LOCK_OWNER_TOKEN}"
maintenance_lock_operation="${MAINTENANCE_LOCK_OPERATION}"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"
MAINTENANCE_LOCK_OWNED="${maintenance_lock_owned}"
MAINTENANCE_LOCK_OWNER_TOKEN="${maintenance_lock_owner_token}"
MAINTENANCE_LOCK_OPERATION="${maintenance_lock_operation}"
MONURA_MAINTENANCE_LOCK_HELD=1
export MONURA_MAINTENANCE_LOCK_HELD
load_runtime

if [[ "${MONURA_ENABLED_MODULES}" != "${configured_modules}" ]]; then
  write_maintenance_journal \
    update configuration-mismatch \
    "Restore MONURA_ENABLED_MODULES to the previous value and run installation/update.sh again." \
    "${configured_modules}" "${MONURA_ENABLED_MODULES}"
  die "The enabled module selection changed unexpectedly during the update."
fi

persist_enabled_modules "${configured_modules}"
update_deployment_info
write_maintenance_journal \
  update rebuilding \
  "Resolve the Compose error, then run installation/update.sh again." \
  "${configured_modules}" "${configured_modules}"
printf '\nRebuilding and restarting Monura...\n'
compose config --quiet
compose build monura
compose up -d monura-db keycloak-db keycloak

write_maintenance_journal \
  update verifying \
  "Check installation/status.sh, resolve the failed service, then run installation/update.sh again." \
  "${configured_modules}" "${configured_modules}"
wait_for_service monura-db 180
wait_for_service keycloak-db 180
wait_for_service keycloak 240
wait_for_keycloak_realm 240
if [[ -n "$(compose ps -q monura 2>/dev/null)" ]]; then
  compose stop monura
fi
verify_configured_module_databases
compose up -d --no-deps monura
wait_for_service monura 240
verify_enabled_module_databases

update_deployment_info
clear_maintenance_journal
release_maintenance_lock
trap - EXIT INT TERM

printf '\nUpdate completed successfully.\n'
compose ps
