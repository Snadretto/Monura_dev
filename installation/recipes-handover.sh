#!/usr/bin/env bash
set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

action="${1:-}"
configuration="${2:-}"
plan_hash="${3:-}"
[[ ( $# -eq 1 && "${action}" == resume ) || ( $# -ge 2 && $# -le 3 && ( "${action}" == plan || "${action}" == apply || "${action}" == lifecycle-plan || "${action}" == lifecycle-apply ) ) ]] || \
  die "Usage: recipes-handover.sh resume | plan|lifecycle-plan <private.json> | apply|lifecycle-apply <private.json> <reviewed-plan-sha256>"
if [[ "${action}" != resume ]]; then
  [[ -f "${configuration}" && ! -L "${configuration}" && "$(stat -c '%a' -- "${configuration}")" == 600 ]] || \
    die "Supply a regular JSON request protected with chmod 600."
fi
if [[ "${action}" == resume ]]; then
  :
elif [[ "${action}" == *plan ]]; then
  [[ $# -eq 2 ]] || die "Plan takes no confirmation hash."
else
  [[ "${plan_hash}" =~ ^[a-f0-9]{64}$ ]] || die "Apply requires the exact reviewed plan hash."
fi
resume_started=0
finish_resume() {
  local resume_exit=$?
  if [[ "${resume_exit}" != 0 && "${resume_started}" == 1 ]]; then compose stop monura || true; fi
  release_maintenance_lock
  return "${resume_exit}"
}

require_command docker
require_command sha256sum
load_runtime
trap release_maintenance_lock EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
acquire_maintenance_lock recipes-handover
load_runtime
pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
[[ -z "${pending_operation}" || "${pending_operation}" == recipes-handover ]] || die "Recover pending ${pending_operation} maintenance first."
if [[ "${action}" == resume ]]; then
  stage="$(maintenance_journal_value STAGE 2>/dev/null || true)"
  [[ "${pending_operation}" == recipes-handover && ( "${stage}" == completed || "${stage}" == resuming ) ]] || \
    die "Only completed ownership maintenance can resume; finish the identical reviewed apply first."
  [[ "$(maintenance_journal_value TARGET_MODULES 2>/dev/null || true)" == "${MONURA_ENABLED_MODULES}" ]] || \
    die "Restore the recorded module selection before resume; enable additional modules explicitly afterwards."
  trap 'finish_resume' EXIT
  write_maintenance_journal recipes-handover resuming \
    "Keep external writers stopped. Resolve verification/startup and rerun recipes-handover.sh resume; preserve the original backup and database journal." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" 0 "$(maintenance_journal_value BACKUP_DIR 2>/dev/null || true)"
  compose stop monura
  compose config --quiet
  compose build monura
  compose up -d monura-db keycloak-db keycloak
  wait_for_service monura-db 180
  wait_for_service keycloak-db 180
  wait_for_service keycloak 240
  wait_for_keycloak_realm 240
  compose run --rm --no-deps -T monura node scripts/module-maintenance.mjs verify-recipes-release
  resume_started=1
  compose up -d --no-deps monura
  wait_for_service monura 240
  verify_enabled_module_databases
  rm -f -- "${RUNTIME_DIR}/recipes-handover-backup-path" "${RUNTIME_DIR}/recipes-handover-configuration.env"
  clear_maintenance_journal
  resume_started=0
  printf '\nVerified Recipes runtime resumed. Original backups and the database ownership journal are preserved.\n'
  exit 0
fi
[[ "$(maintenance_journal_value STAGE 2>/dev/null || true)" != resuming ]] || die "Finish recipes-handover.sh resume before another ownership operation."
running_id="$(compose ps --status running -q monura)" || die "Could not verify application maintenance state."
[[ -z "${running_id}" ]] || die "Stop Monura and every other application writer before planning or applying the handover."

if [[ "${action}" == *plan ]]; then
  compose run --rm --no-deps -T monura node scripts/recipes-handover.mjs "${action}" <"${configuration}"
  exit 0
fi

backup_result="${RUNTIME_DIR}/recipes-handover-backup-path"
configuration_candidate="${RUNTIME_DIR}/recipes-handover-configuration.env"
stage="$(maintenance_journal_value STAGE 2>/dev/null || true)"
[[ "${stage}" != applying || -s "${backup_result}" ]] || die "Original prepared backup path is missing; recover it instead of replacing it."
# An interrupted apply reuses its original verified backup. Replacing it would
# invalidate the durable database journal and the reviewed source generation.
if [[ ! -s "${backup_result}" || ( "${stage}" == completed && "${action}" == lifecycle-apply ) ]]; then
  umask 077
  : >"${backup_result}"
  # Capture configuration before the database snapshot and retain it even if
  # backup publication or copying its sidecar is interrupted.
  if [[ "${stage}" != backing-up || ! -f "${configuration_candidate}" ]]; then
    cp -- "${ENV_FILE}" "${configuration_candidate}.tmp"
    chmod 600 "${configuration_candidate}.tmp"
    mv -f -- "${configuration_candidate}.tmp" "${configuration_candidate}"
  fi
  write_maintenance_journal recipes-handover backing-up \
    "Keep all application writers stopped. Rerun the same Recipes maintenance command."
  MONURA_BACKUP_REASON=recipes-handover MONURA_BACKUP_RESULT_FILE="${backup_result}" \
    bash "${INSTALLATION_DIR}/backup.sh"
  backup_dir="$(cat -- "${backup_result}")"
  umask 077
  configuration_snapshot="${backup_dir}.private-config.env"
  [[ ! -e "${configuration_snapshot}" ]] || die "Configuration backup already exists; inspect maintenance recovery state."
  cp -- "${configuration_candidate}" "${configuration_snapshot}"
  chmod 600 "${configuration_snapshot}"
else
  backup_dir="$(cat -- "${backup_result}")"
  configuration_snapshot="${backup_dir}.private-config.env"
  if [[ ! -e "${configuration_snapshot}" && "${stage}" == backing-up && -f "${configuration_candidate}" ]]; then
    cp -- "${configuration_candidate}" "${configuration_snapshot}"
    chmod 600 "${configuration_snapshot}"
  fi
fi
[[ -d "${backup_dir}" && -f "${configuration_snapshot}" ]] || die "Original complete backup/configuration snapshot is missing; recover it before resuming."
write_maintenance_journal recipes-handover applying \
  "Keep writers stopped; resume the identical request/hash with the recorded backup, or restore both databases, uploads and the private configuration with its matching source revision." \
  "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" 0 "${backup_dir}"
compose run --rm --no-deps -T \
  -v "${backup_dir}:/monura-recipes-backup:ro" \
  -v "${configuration_snapshot}:/monura-recipes-configuration.env:ro" \
  monura node scripts/recipes-handover.mjs "${action}" "${plan_hash}" \
  /monura-recipes-backup /monura-recipes-configuration.env --writers-stopped <"${configuration}"
write_maintenance_journal recipes-handover completed \
  "Ownership maintenance completed. Run recipes-handover.sh resume to verify the integrated runtime and restart; preserve database journal and backups." \
  "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" 0 "${backup_dir}"
printf '\nRecipes ownership maintenance completed; Monura remains stopped.\n'
printf 'Run recipes-handover.sh resume for verified runtime startup. Do not clear the database ownership journal or reset ledgers.\n'
