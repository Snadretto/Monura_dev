#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

require_command docker
load_runtime

BACKUP_DIR="${1:-}"
[[ -n "${BACKUP_DIR}" ]] || die "Usage: ${INSTALLATION_DIR}/restore.sh ${RUNTIME_DIR}/backups/<timestamp>"
BACKUP_DIR="$(cd -- "${BACKUP_DIR}" 2>/dev/null && pwd)" || die "Backup directory not found."

[[ -s "${BACKUP_DIR}/monura.dump" ]] || die "Missing ${BACKUP_DIR}/monura.dump"
[[ -s "${BACKUP_DIR}/keycloak.dump" ]] || die "Missing ${BACKUP_DIR}/keycloak.dump"

printf 'WARNING: This replaces all current Monura and Keycloak data.\n'
printf 'Backup directory: %s\n' "${BACKUP_DIR}"
read -r -p 'Type RESTORE to continue: ' confirmation
[[ "${confirmation}" == "RESTORE" ]] || die "Restore cancelled."

printf 'Stopping application services...\n'
compose stop monura keycloak

restore_database() {
  local service="$1"
  local database="$2"
  local username="$3"
  local dump_file="$4"

  printf 'Restoring %s...\n' "${database}"
  compose exec -T "${service}" dropdb --username="${username}" --if-exists "${database}"
  compose exec -T "${service}" createdb --username="${username}" "${database}"
  compose exec -T "${service}" pg_restore \
    --username="${username}" \
    --dbname="${database}" \
    --no-owner \
    --no-privileges <"${dump_file}"
}

restore_database monura-db monura monura "${BACKUP_DIR}/monura.dump"
restore_database keycloak-db keycloak keycloak "${BACKUP_DIR}/keycloak.dump"

printf 'Starting application services...\n'
compose up -d
wait_for_service monura 240
wait_for_service keycloak 240
wait_for_keycloak_realm 240

printf '\nRestore completed successfully.\n'
