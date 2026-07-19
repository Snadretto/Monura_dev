#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

RESTORE_LOCK_ACQUIRED=0
RESTORE_CONFIRMED=0
SERVICES_TOUCHED=0
DESTRUCTIVE_RESTORE_STARTED=0
MONURA_WAS_RUNNING=0
KEYCLOAK_WAS_RUNNING=0

restart_previous_services() {
  local -a services=()

  (( MONURA_WAS_RUNNING )) && services+=(monura)
  (( KEYCLOAK_WAS_RUNNING )) && services+=(keycloak)
  if (( ${#services[@]} > 0 )); then
    compose up -d "${services[@]}" >/dev/null 2>&1 || true
  fi
}

cleanup_restore() {
  local exit_code="$1"

  if (( exit_code != 0 && RESTORE_CONFIRMED && SERVICES_TOUCHED )); then
    if (( DESTRUCTIVE_RESTORE_STARTED )); then
      compose stop monura keycloak >/dev/null 2>&1 || true
      printf '\nRestore did not complete after database replacement began.\n' >&2
      printf 'Monura and Keycloak application services have been left stopped to avoid serving partial state.\n' >&2
      printf 'Fix the reported cause, then rerun the same verified backup:\n' >&2
      printf '  bash %q %q\n' "${INSTALLATION_DIR}/restore.sh" "${BACKUP_DIR}" >&2
    else
      restart_previous_services
      printf '\nRestore stopped before either database was replaced; previously running services were restarted.\n' >&2
    fi
  fi

  if (( RESTORE_LOCK_ACQUIRED || MAINTENANCE_LOCK_OWNED )); then
    release_maintenance_lock
  fi

  return "${exit_code}"
}

trap 'cleanup_restore "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

read_manifest_value() {
  local key="$1"
  local line

  MANIFEST_VALUE=""
  MANIFEST_VALUE_PRESENT=0
  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" == "${key}="* ]]; then
      (( MANIFEST_VALUE_PRESENT == 0 )) || die "Backup manifest contains duplicate ${key} entries."
      MANIFEST_VALUE="${line#*=}"
      MANIFEST_VALUE_PRESENT=1
    fi
  done <"${BACKUP_DIR}/backup-manifest.env"
}

validate_manifest_syntax() {
  local line

  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" =~ ^[A-Z0-9_]+=[A-Za-z0-9.,:/_-]*$ ]] || \
      die "Backup manifest contains an unsafe or malformed line."
  done <"${BACKUP_DIR}/backup-manifest.env"
}

validate_checksum_manifest() {
  local line
  local filename
  local monura_entries=0
  local keycloak_entries=0
  local deployment_entries=0
  local manifest_entries=0
  local uploads_entries=0

  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" =~ ^[a-fA-F0-9]{64}[[:space:]][[:space:]]([A-Za-z0-9._-]+)$ ]]; then
      filename="${BASH_REMATCH[1]}"
    elif [[ "${line}" =~ ^[a-fA-F0-9]{64}[[:space:]]\*([A-Za-z0-9._-]+)$ ]]; then
      filename="${BASH_REMATCH[1]}"
    else
      die "SHA256SUMS contains an unsafe or malformed entry."
    fi
    case "${filename}" in
      monura.dump) monura_entries=$((monura_entries + 1)) ;;
      keycloak.dump) keycloak_entries=$((keycloak_entries + 1)) ;;
      deployment-info.txt) deployment_entries=$((deployment_entries + 1)) ;;
      backup-manifest.env) manifest_entries=$((manifest_entries + 1)) ;;
      monura-uploads.tar.gz) uploads_entries=$((uploads_entries + 1)) ;;
      *) die "SHA256SUMS references an unexpected file: ${filename}" ;;
    esac
  done <"${BACKUP_DIR}/SHA256SUMS"

  (( monura_entries == 1 )) || die "SHA256SUMS must contain exactly one monura.dump entry."
  (( keycloak_entries == 1 )) || die "SHA256SUMS must contain exactly one keycloak.dump entry."
  if (( LEGACY_BACKUP == 0 )); then
    (( deployment_entries == 1 )) || \
      die "SHA256SUMS must contain exactly one deployment-info.txt entry."
    (( manifest_entries == 1 )) || \
      die "SHA256SUMS must contain exactly one backup-manifest.env entry."
    if (( BACKUP_FORMAT_VERSION >= 2 )); then
      (( uploads_entries == 1 )) || \
        die "SHA256SUMS must contain exactly one monura-uploads.tar.gz entry."
    else
      (( uploads_entries == 0 )) || die "Backup format 1 must not contain an upload archive."
    fi
  else
    (( deployment_entries <= 1 && manifest_entries == 0 && uploads_entries == 0 )) || \
      die "Legacy SHA256SUMS contains inconsistent metadata entries."
  fi
}

restore_database() {
  local service="$1"
  local database="$2"
  local username="$3"
  local dump_file="$4"

  printf 'Restoring %s...\n' "${database}"
  compose exec -T "${service}" dropdb \
    --username="${username}" \
    --force \
    --if-exists \
    "${database}"
  compose exec -T "${service}" createdb --username="${username}" "${database}"
  compose exec -T "${service}" pg_restore \
    --username="${username}" \
    --dbname="${database}" \
    --no-owner \
    --no-privileges \
    --exit-on-error \
    --single-transaction <"${dump_file}"
}

require_command docker
require_command sha256sum
require_command tar
load_runtime

acquire_maintenance_lock "restore"
RESTORE_LOCK_ACQUIRED=1
load_runtime

BACKUP_DIR="${1:-}"
[[ -n "${BACKUP_DIR}" ]] || die "Usage: ${INSTALLATION_DIR}/restore.sh ${RUNTIME_DIR}/backups/<timestamp>"
[[ $# -eq 1 ]] || die "Usage: ${INSTALLATION_DIR}/restore.sh ${RUNTIME_DIR}/backups/<timestamp>"
BACKUP_DIR="$(cd -- "${BACKUP_DIR}" 2>/dev/null && pwd)" || die "Backup directory not found."

pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
pending_backup_dir="$(maintenance_journal_value BACKUP_DIR 2>/dev/null || true)"
RESTORE_PREVIOUS_MODULES="$(maintenance_journal_value PREVIOUS_MODULES 2>/dev/null || true)"
RESTORE_PREVIOUS_MODULES="${RESTORE_PREVIOUS_MODULES:-${MONURA_ENABLED_MODULES}}"
RESTORE_PREVIOUS_MODULES="$(normalize_enabled_modules "${RESTORE_PREVIOUS_MODULES}")" || \
  die "The pending restore journal has an invalid previous module selection."
if [[ "${pending_operation}" == "restore" && -n "${pending_backup_dir}" && \
  "${pending_backup_dir}" != "${BACKUP_DIR}" ]]; then
  die "The interrupted restore must be recovered from ${pending_backup_dir}."
fi
if [[ -n "${pending_operation}" ]]; then
  printf 'Pending %s maintenance will be resolved only after this restore completes.\n' \
    "${pending_operation}" >&2
fi

[[ -s "${BACKUP_DIR}/monura.dump" ]] || die "Missing or empty ${BACKUP_DIR}/monura.dump"
[[ -s "${BACKUP_DIR}/keycloak.dump" ]] || die "Missing or empty ${BACKUP_DIR}/keycloak.dump"
[[ -s "${BACKUP_DIR}/SHA256SUMS" ]] || die "Missing or empty ${BACKUP_DIR}/SHA256SUMS"

LEGACY_BACKUP=0
BACKUP_FORMAT_VERSION=0
BACKUP_MODULES="${MONURA_LEGACY_DEFAULT_MODULES}"
if [[ -f "${BACKUP_DIR}/backup-manifest.env" ]]; then
  [[ -f "${BACKUP_DIR}/COMPLETE" ]] || die "Backup is incomplete: missing COMPLETE marker."
  [[ -s "${BACKUP_DIR}/deployment-info.txt" ]] || \
    die "Backup is incomplete: missing deployment-info.txt."
  validate_manifest_syntax

  read_manifest_value MONURA_BACKUP_FORMAT_VERSION
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its format version."
  [[ "${MANIFEST_VALUE}" == "1" || "${MANIFEST_VALUE}" == "2" ]] || \
    die "Unsupported backup format version: ${MANIFEST_VALUE}"
  BACKUP_FORMAT_VERSION="${MANIFEST_VALUE}"

  read_manifest_value MONURA_BACKUP_CREATED_AT
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its creation timestamp."
  [[ "${MANIFEST_VALUE}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || \
    die "Backup manifest contains an invalid creation timestamp."

  read_manifest_value MONURA_BACKUP_GIT_REVISION
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its Git revision."
  [[ "${MANIFEST_VALUE}" =~ ^([a-f0-9]{40,64}|unknown)$ ]] || \
    die "Backup manifest contains an invalid Git revision."

  read_manifest_value MONURA_BACKUP_REASON
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its reason."
  [[ "${MANIFEST_VALUE}" =~ ^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$ ]] || \
    die "Backup manifest contains an invalid backup reason."

  read_manifest_value MONURA_BACKUP_OPERATION_ID
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its operation ID."
  [[ "${MANIFEST_VALUE}" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$ ]] || \
    die "Backup manifest contains an invalid operation ID."

  read_manifest_value MONURA_ENABLED_MODULES
  (( MANIFEST_VALUE_PRESENT )) || die "Backup manifest is missing its module selection."
  BACKUP_MODULES="$(normalize_enabled_modules "${MANIFEST_VALUE}")" || \
    die "Backup manifest contains an invalid module selection."
else
  LEGACY_BACKUP=1
  printf 'Legacy backup detected; module selection defaults to %s.\n' "${MONURA_LEGACY_DEFAULT_MODULES}"
fi

if (( BACKUP_FORMAT_VERSION >= 2 )); then
  [[ -s "${BACKUP_DIR}/monura-uploads.tar.gz" ]] || \
    die "Backup is incomplete: missing monura-uploads.tar.gz."
  while IFS= read -r archive_entry; do
    case "${archive_entry}" in
      /*|../*|*/../*|*/..) die "Protected upload archive contains an unsafe path." ;;
    esac
  done < <(tar -tzf "${BACKUP_DIR}/monura-uploads.tar.gz")
fi

validate_checksum_manifest
printf 'Verifying backup checksums...\n'
(
  cd -- "${BACKUP_DIR}"
  sha256sum --check --strict SHA256SUMS >/dev/null
) || die "Backup checksum verification failed."

printf 'Verifying backup archive structure...\n'
compose exec -T monura-db pg_restore --list <"${BACKUP_DIR}/monura.dump" >/dev/null || \
  die "The Monura database dump failed archive verification."
compose exec -T keycloak-db pg_restore --list <"${BACKUP_DIR}/keycloak.dump" >/dev/null || \
  die "The Keycloak database dump failed archive verification."

printf 'WARNING: This replaces all current Monura and Keycloak data.\n'
printf 'Backup directory: %s\n' "${BACKUP_DIR}"
printf 'Modules restored from backup: %s\n' "${BACKUP_MODULES}"
read -r -p 'Type RESTORE to continue: ' confirmation
[[ "${confirmation}" == "RESTORE" ]] || die "Restore cancelled."
RESTORE_CONFIRMED=1

monura_running_id="$(compose ps --status running -q monura 2>/dev/null)" || \
  die "Could not determine whether Monura is running; no services were stopped."
keycloak_running_id="$(compose ps --status running -q keycloak 2>/dev/null)" || \
  die "Could not determine whether Keycloak is running; no services were stopped."
[[ -n "${monura_running_id}" ]] && MONURA_WAS_RUNNING=1
[[ -n "${keycloak_running_id}" ]] && KEYCLOAK_WAS_RUNNING=1

write_maintenance_journal \
  restore prepared \
  "Rerun restore.sh with the recorded BACKUP_DIR; no database has been replaced yet." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"
printf 'Stopping application services...\n'
SERVICES_TOUCHED=1
compose stop monura keycloak
write_maintenance_journal \
  restore services-stopped \
  "Rerun restore.sh with the recorded BACKUP_DIR; application services are stopped." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"

DESTRUCTIVE_RESTORE_STARTED=1
write_maintenance_journal \
  restore restoring-monura \
  "Rerun restore.sh with the recorded BACKUP_DIR; keep application services stopped." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"
restore_database monura-db monura monura "${BACKUP_DIR}/monura.dump"
write_maintenance_journal \
  restore restoring-keycloak \
  "Rerun restore.sh with the recorded BACKUP_DIR; Monura was replaced and services must remain stopped." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"
restore_database keycloak-db keycloak keycloak "${BACKUP_DIR}/keycloak.dump"
printf 'Restoring protected uploads...\n'
if (( BACKUP_FORMAT_VERSION >= 2 )); then
  compose run --rm --no-deps -T monura sh -c \
    'mkdir -p /var/lib/monura/uploads && find /var/lib/monura/uploads -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + && tar -C /var/lib/monura/uploads -xzf -' \
    <"${BACKUP_DIR}/monura-uploads.tar.gz"
else
  compose run --rm --no-deps -T monura sh -c \
    'mkdir -p /var/lib/monura/uploads && find /var/lib/monura/uploads -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +'
fi
write_maintenance_journal \
  restore databases-restored \
  "Rerun restore.sh with the recorded BACKUP_DIR to revalidate both databases and configuration." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"

persist_enabled_modules "${BACKUP_MODULES}"
MONURA_ENABLED_MODULES="${BACKUP_MODULES}"
export MONURA_ENABLED_MODULES
update_deployment_info

write_maintenance_journal \
  restore verifying \
  "Rerun restore.sh with the recorded BACKUP_DIR; databases and module selection were restored but verification is incomplete." \
  "${RESTORE_PREVIOUS_MODULES}" "${BACKUP_MODULES}" "${MONURA_WAS_RUNNING}" "${BACKUP_DIR}"
verify_configured_module_databases
printf 'Starting application services...\n'
compose up -d
wait_for_service monura 240
wait_for_service keycloak 240
wait_for_keycloak_realm 240
verify_enabled_module_databases
clear_maintenance_journal

printf '\nRestore completed successfully.\n'
printf 'Restored modules: %s\n' "${MONURA_ENABLED_MODULES}"
