#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

PARTIAL_BACKUP_DIR=""
BACKUP_RESULT_TEMP=""
BACKUP_LOCK_ACQUIRED=0
BACKUP_PUBLISHED=0
BACKUP_SERVICES_PAUSED=0
BACKUP_OWNS_JOURNAL=0
BACKUP_MONURA_WAS_RUNNING=0
BACKUP_KEYCLOAK_WAS_RUNNING=0

resume_backup_services() {
  local -a services=()
  (( BACKUP_MONURA_WAS_RUNNING )) && services+=(monura)
  (( BACKUP_KEYCLOAK_WAS_RUNNING )) && services+=(keycloak)
  if (( ${#services[@]} )); then compose up -d --no-deps "${services[@]}" || return 1; fi
  rm -f -- "${BACKUP_SERVICE_STATE}"
  if (( BACKUP_OWNS_JOURNAL )); then clear_maintenance_journal; fi
}

cleanup_backup() {
  local exit_code="$1"

  if (( BACKUP_SERVICES_PAUSED )); then
    if ! resume_backup_services; then
      printf 'Could not restore service state. Rerun backup.sh; recovery state is in %s.\n' "${BACKUP_SERVICE_STATE}" >&2
      exit_code=1
    fi
  fi

  if [[ -n "${PARTIAL_BACKUP_DIR}" && -d "${PARTIAL_BACKUP_DIR}" ]]; then
    case "${PARTIAL_BACKUP_DIR}" in
      "${BACKUP_ROOT}"/.*.partial.*)
        rm -rf -- "${PARTIAL_BACKUP_DIR}" || \
          printf 'WARNING: Could not remove incomplete backup: %s\n' \
            "${PARTIAL_BACKUP_DIR}" >&2
        ;;
      *)
        printf 'WARNING: Refusing to remove unexpected partial-backup path: %s\n' \
          "${PARTIAL_BACKUP_DIR}" >&2
        ;;
    esac
  fi

  if [[ -n "${BACKUP_RESULT_TEMP}" ]]; then
    rm -f -- "${BACKUP_RESULT_TEMP}" || true
  fi

  if (( BACKUP_LOCK_ACQUIRED || MAINTENANCE_LOCK_OWNED )); then
    release_maintenance_lock
  fi

  if (( exit_code != 0 )); then
    if (( BACKUP_PUBLISHED )); then
      printf 'Backup data was published at %s, but finishing the backup workflow failed.\n' \
        "${BACKUP_DIR}" >&2
    else
      printf 'Backup failed; no completed backup was published.\n' >&2
    fi
  fi

  trap - EXIT
  exit "${exit_code}"
}

trap 'cleanup_backup "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

require_command docker
require_command sha256sum
require_command tar
load_runtime

if [[ "${MONURA_MAINTENANCE_LOCK_HELD:-0}" != "1" ]]; then
  acquire_maintenance_lock "backup"
  BACKUP_LOCK_ACQUIRED=1
else
  validate_inherited_maintenance_lock
fi
load_runtime

BACKUP_ROOT="${RUNTIME_DIR}/backups"
BACKUP_SERVICE_STATE="${RUNTIME_DIR}/backup-services.env"
BACKUP_TIME="$(date -u +'%Y-%m-%dT%H-%M-%SZ')"
BACKUP_CREATED_AT="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
BACKUP_REASON="${MONURA_BACKUP_REASON:-manual}"
BACKUP_OPERATION_ID="${MONURA_BACKUP_OPERATION_ID:-backup-${BACKUP_TIME}-$$}"

[[ "${BACKUP_REASON}" =~ ^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$ ]] || \
  die "MONURA_BACKUP_REASON contains unsupported characters."
[[ "${BACKUP_OPERATION_ID}" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$ ]] || \
  die "MONURA_BACKUP_OPERATION_ID contains unsupported characters."
normalized_backup_modules="$(normalize_enabled_modules "${MONURA_ENABLED_MODULES}")" || \
  die "The active module selection is not safe to record in a backup manifest."
[[ "${normalized_backup_modules}" == "${MONURA_ENABLED_MODULES}" ]] || \
  die "The active module selection is not canonical."

if [[ -n "${MONURA_BACKUP_RESULT_FILE:-}" ]]; then
  [[ "${MONURA_BACKUP_RESULT_FILE}" != *$'\n'* && "${MONURA_BACKUP_RESULT_FILE}" != *$'\r'* ]] || \
    die "MONURA_BACKUP_RESULT_FILE contains an unsupported line break."
  [[ -d "$(dirname -- "${MONURA_BACKUP_RESULT_FILE}")" ]] || \
    die "The directory for MONURA_BACKUP_RESULT_FILE does not exist."
fi

if command -v git >/dev/null 2>&1; then
  BACKUP_GIT_REVISION="$(git -C "${PROJECT_DIR}" rev-parse --verify HEAD 2>/dev/null || true)"
fi
BACKUP_GIT_REVISION="${BACKUP_GIT_REVISION:-unknown}"
[[ "${BACKUP_GIT_REVISION}" =~ ^([a-f0-9]{40,64}|unknown)$ ]] || \
  die "The project revision is not safe to record in a backup manifest."

umask 077
mkdir -p -- "${BACKUP_ROOT}"
PARTIAL_BACKUP_DIR="$(mktemp -d "${BACKUP_ROOT}/.${BACKUP_TIME}.partial.XXXXXX")"

BACKUP_DIR="${BACKUP_ROOT}/${BACKUP_TIME}"
backup_suffix=0
while [[ -e "${BACKUP_DIR}" ]]; do
  backup_suffix=$((backup_suffix + 1))
  BACKUP_DIR="${BACKUP_ROOT}/${BACKUP_TIME}-${backup_suffix}"
done

if [[ -n "${MONURA_BACKUP_RESULT_FILE:-}" ]]; then
  : >"${MONURA_BACKUP_RESULT_FILE}"
fi

update_deployment_info
[[ -s "${INFO_FILE}" ]] || die "Missing or empty deployment information file: ${INFO_FILE}"

# Quiesce both writers for the entire DB + uploads snapshot. A private durable
# subjournal also works when backup inherits an update/restore/purge lock.
if [[ -f "${BACKUP_SERVICE_STATE}" ]]; then
  BACKUP_MONURA_WAS_RUNNING="$(awk -F= '$1 == "MONURA_WAS_RUNNING" { print $2 }' "${BACKUP_SERVICE_STATE}")"
  BACKUP_KEYCLOAK_WAS_RUNNING="$(awk -F= '$1 == "KEYCLOAK_WAS_RUNNING" { print $2 }' "${BACKUP_SERVICE_STATE}")"
  [[ "${BACKUP_MONURA_WAS_RUNNING}" =~ ^[01]$ && "${BACKUP_KEYCLOAK_WAS_RUNNING}" =~ ^[01]$ ]] || \
    die "Invalid backup service recovery state; inspect ${BACKUP_SERVICE_STATE}."
else
  monura_running_id="$(compose ps --status running -q monura)" || die "Could not inspect Monura before backup."
  keycloak_running_id="$(compose ps --status running -q keycloak)" || die "Could not inspect Keycloak before backup."
  [[ -n "${monura_running_id}" ]] && BACKUP_MONURA_WAS_RUNNING=1
  [[ -n "${keycloak_running_id}" ]] && BACKUP_KEYCLOAK_WAS_RUNNING=1
  service_state_temp="$(mktemp "${BACKUP_SERVICE_STATE}.XXXXXX")"
  printf 'MONURA_WAS_RUNNING=%s\nKEYCLOAK_WAS_RUNNING=%s\n' \
    "${BACKUP_MONURA_WAS_RUNNING}" "${BACKUP_KEYCLOAK_WAS_RUNNING}" >"${service_state_temp}"
  chmod 600 "${service_state_temp}"
  mv -f -- "${service_state_temp}" "${BACKUP_SERVICE_STATE}"
fi
pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
if (( BACKUP_LOCK_ACQUIRED )) && [[ -z "${pending_operation}" || "${pending_operation}" == backup ]]; then
  BACKUP_OWNS_JOURNAL=1
  write_maintenance_journal backup snapshotting \
    "Rerun backup.sh to repeat the snapshot and restore the saved application service state." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${BACKUP_MONURA_WAS_RUNNING}"
fi
BACKUP_SERVICES_PAUSED=1
printf 'Pausing Monura and Keycloak for a consistent all-household backup...\n'
compose stop monura keycloak

printf 'Backing up the Monura database...\n'
compose exec -T monura-db pg_dump \
  --username=monura \
  --dbname=monura \
  --format=custom \
  --no-owner \
  --no-privileges >"${PARTIAL_BACKUP_DIR}/monura.dump"
[[ -s "${PARTIAL_BACKUP_DIR}/monura.dump" ]] || die "The Monura database dump is empty."

printf 'Backing up the Keycloak database...\n'
compose exec -T keycloak-db pg_dump \
  --username=keycloak \
  --dbname=keycloak \
  --format=custom \
  --no-owner \
  --no-privileges >"${PARTIAL_BACKUP_DIR}/keycloak.dump"
[[ -s "${PARTIAL_BACKUP_DIR}/keycloak.dump" ]] || die "The Keycloak database dump is empty."

printf 'Backing up protected uploads...\n'
compose run --rm --no-deps -T monura \
  sh -c 'mkdir -p /var/lib/monura/uploads && tar -C /var/lib/monura/uploads -czf - .' \
  >"${PARTIAL_BACKUP_DIR}/monura-uploads.tar.gz"
[[ -s "${PARTIAL_BACKUP_DIR}/monura-uploads.tar.gz" ]] || die "The protected upload archive is empty."
tar -tzf "${PARTIAL_BACKUP_DIR}/monura-uploads.tar.gz" >/dev/null || \
  die "The protected upload archive failed verification."

printf 'Verifying backup archive structure...\n'
compose exec -T monura-db pg_restore --list \
  <"${PARTIAL_BACKUP_DIR}/monura.dump" >/dev/null || \
  die "The Monura database dump failed archive verification."
compose exec -T keycloak-db pg_restore --list \
  <"${PARTIAL_BACKUP_DIR}/keycloak.dump" >/dev/null || \
  die "The Keycloak database dump failed archive verification."

cp -- "${INFO_FILE}" "${PARTIAL_BACKUP_DIR}/deployment-info.txt"

{
  printf 'MONURA_BACKUP_FORMAT_VERSION=2\n'
  printf 'MONURA_BACKUP_CREATED_AT=%s\n' "${BACKUP_CREATED_AT}"
  printf 'MONURA_BACKUP_GIT_REVISION=%s\n' "${BACKUP_GIT_REVISION}"
  printf 'MONURA_ENABLED_MODULES=%s\n' "${MONURA_ENABLED_MODULES}"
  printf 'MONURA_BACKUP_REASON=%s\n' "${BACKUP_REASON}"
  printf 'MONURA_BACKUP_OPERATION_ID=%s\n' "${BACKUP_OPERATION_ID}"
} >"${PARTIAL_BACKUP_DIR}/backup-manifest.env"

(
  cd -- "${PARTIAL_BACKUP_DIR}"
  sha256sum \
    monura.dump \
    keycloak.dump \
    monura-uploads.tar.gz \
    deployment-info.txt \
    backup-manifest.env >SHA256SUMS
  sha256sum --check --strict SHA256SUMS >/dev/null
)

chmod -R go-rwx -- "${PARTIAL_BACKUP_DIR}"
: >"${PARTIAL_BACKUP_DIR}/COMPLETE"

mv -T -- "${PARTIAL_BACKUP_DIR}" "${BACKUP_DIR}"
PARTIAL_BACKUP_DIR=""
BACKUP_PUBLISHED=1

if [[ -n "${MONURA_BACKUP_RESULT_FILE:-}" ]]; then
  BACKUP_RESULT_TEMP="${MONURA_BACKUP_RESULT_FILE}.tmp.$$"
  printf '%s\n' "${BACKUP_DIR}" >"${BACKUP_RESULT_TEMP}"
  mv -f -- "${BACKUP_RESULT_TEMP}" "${MONURA_BACKUP_RESULT_FILE}"
  BACKUP_RESULT_TEMP=""
fi

printf '\nBackup completed:\n%s\n' "${BACKUP_DIR}"
printf 'Modules recorded in backup: %s\n' "${MONURA_ENABLED_MODULES}"
printf 'This directory contains private household and authentication data. Store it securely.\n'
