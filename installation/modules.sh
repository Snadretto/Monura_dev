#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

EXIT_USAGE=2
EXIT_SAFETY=3
PURGE_APP_STOPPED=0
PURGE_APP_WAS_RUNNING=0
PURGE_CLEAR_JOURNAL_ON_RECOVERY=0

fail_with_code() {
  local exit_code="$1"
  shift
  printf 'ERROR: %s\n' "$*" >&2
  exit "${exit_code}"
}

usage() {
  cat <<EOF
Usage:
  ${INSTALLATION_DIR}/modules.sh list [--json]
  ${INSTALLATION_DIR}/modules.sh enable <module>...
  ${INSTALLATION_DIR}/modules.sh disable <module>...
  ${INSTALLATION_DIR}/modules.sh purge <module> [--confirm-purge-module-data=<module>]

Modules: pantry, planning, budget, vehicles, recipes
Recipes can be configured but is not available yet.
EOF
}

normalize_module_arguments() {
  local joined
  local IFS=,

  (( $# > 0 )) || return 1
  joined="$*"
  normalize_enabled_modules "${joined}"
}

configured_modules_json() {
  local selection="$1"
  local module_id
  local separator=""

  printf '{"enabledModuleIds":['
  for module_id in "${MONURA_MODULE_IDS[@]}"; do
    if module_selection_contains "${selection}" "${module_id}"; then
      printf '%s"%s"' "${separator}" "${module_id}"
      separator=,
    fi
  done
  printf '],"extensions":['
  if [[ "$(module_integration_status "${selection}")" == "enabled" ]]; then
    printf '"pantry-planning"'
  fi
  printf ']}\n'
}

list_modules() {
  local output_json="${1:-0}"
  local module_id
  local state

  if [[ "${output_json}" == "1" ]]; then
    configured_modules_json "${MONURA_ENABLED_MODULES}"
    return 0
  fi

  printf 'Configured top-level modules\n'
  printf '%s\n' '----------------------------'
  for module_id in "${MONURA_MODULE_IDS[@]}"; do
    state="disabled"
    if module_selection_contains "${MONURA_ENABLED_MODULES}" "${module_id}"; then
      state="enabled"
    fi
    printf '%-10s %s\n' "${module_id}" "${state}"
  done
  printf '\nRecipes is registered for configuration but is not available yet.\n'
  printf '\nActive integrations\n'
  printf '%s\n' '-------------------'
  if [[ "$(module_integration_status "${MONURA_ENABLED_MODULES}")" == "enabled" ]]; then
    printf 'pantry-planning enabled\n'
  else
    printf 'none\n'
  fi
  if (( MONURA_MODULE_CONFIG_WAS_MISSING )); then
    printf '\nLegacy configuration: MONURA_ENABLED_MODULES is absent; the pre-Vehicles module set is effective.\n'
    printf 'The next module mutation or update will persist the canonical setting.\n'
  fi
  printf '\n'
  print_maintenance_journal_status || true
}

selection_after_enable() {
  local current="$1"
  local requested="$2"
  normalize_enabled_modules "${current},${requested}"
}

selection_after_disable() {
  local current="$1"
  local requested="$2"
  local module_id
  local -a remaining=()
  local IFS=,

  for module_id in "${MONURA_MODULE_IDS[@]}"; do
    if module_selection_contains "${current}" "${module_id}" && \
      ! module_selection_contains "${requested}" "${module_id}"; then
      remaining+=("${module_id}")
    fi
  done
  (( ${#remaining[@]} > 0 )) || return 1
  normalize_enabled_modules "${remaining[*]}"
}

recreate_monura() {
  compose config --quiet && \
    verify_configured_module_databases && \
    compose up -d --no-deps --force-recreate monura && \
    (wait_for_service monura 240) && \
    verify_enabled_module_databases
}

start_monura() {
  compose config --quiet && \
    verify_configured_module_databases && \
    compose up -d --no-deps monura && \
    (wait_for_service monura 240) && \
    verify_enabled_module_databases
}

rollback_module_selection() {
  local previous_modules="$1"
  local failed_target="$2"

  printf 'Rolling module configuration back to %s...\n' "${previous_modules}" >&2
  persist_enabled_modules "${previous_modules}"
  write_maintenance_journal \
    module-change rollback \
    "Automatic rollback from ${failed_target}; rerun the intended command after correcting the reported failure." \
    "${previous_modules}" "${failed_target}"

  if recreate_monura; then
    update_deployment_info
    clear_maintenance_journal
    printf 'Previous module configuration restored.\n' >&2
  else
    write_maintenance_journal \
      module-change rollback-failed \
      "Run modules.sh again after repairing Docker/application startup; it will retry recovery." \
      "${previous_modules}" "${failed_target}"
    printf 'ERROR: Automatic rollback could not restore a healthy Monura container.\n' >&2
  fi
}

apply_module_selection() {
  local operation="$1"
  local previous_modules="$2"
  local target_modules="$3"

  write_maintenance_journal \
    module-change prepared \
    "Rerun modules.sh; the desired module selection will be resumed or rolled back." \
    "${previous_modules}" "${target_modules}"
  persist_enabled_modules "${target_modules}"
  write_maintenance_journal \
    module-change config-written \
    "The environment is updated; rerun modules.sh to finish the app-only recreate." \
    "${previous_modules}" "${target_modules}"

  if ! compose config --quiet; then
    rollback_module_selection "${previous_modules}" "${target_modules}"
    fail_with_code 1 "Compose rejected the ${operation} module configuration."
  fi

  write_maintenance_journal \
    module-change restarting \
    "Rerun modules.sh to complete health verification or restore the previous selection." \
    "${previous_modules}" "${target_modules}"
  if ! recreate_monura; then
    rollback_module_selection "${previous_modules}" "${target_modules}"
    fail_with_code 1 "Monura did not become healthy with modules ${target_modules}."
  fi

  update_deployment_info
  clear_maintenance_journal
  printf 'Enabled modules are now: %s\n' "${MONURA_ENABLED_MODULES}"
}

recover_pending_operation() {
  local operation
  local previous_modules
  local target_modules
  local app_was_running

  [[ -s "${MAINTENANCE_JOURNAL_FILE}" ]] || return 0
  operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
  previous_modules="$(maintenance_journal_value PREVIOUS_MODULES 2>/dev/null || true)"
  target_modules="$(maintenance_journal_value TARGET_MODULES 2>/dev/null || true)"

  case "${operation}" in
    module-change)
      previous_modules="$(normalize_enabled_modules "${previous_modules}")" || \
        fail_with_code 1 "The maintenance journal has an invalid previous module selection."
      target_modules="$(normalize_enabled_modules "${target_modules}")" || \
        fail_with_code 1 "The maintenance journal has an invalid target module selection."
      printf 'Resuming interrupted module change to %s...\n' "${target_modules}"
      persist_enabled_modules "${target_modules}"
      if recreate_monura; then
        update_deployment_info
        clear_maintenance_journal
        printf 'Interrupted module change completed.\n'
      else
        rollback_module_selection "${previous_modules}" "${target_modules}"
        fail_with_code 1 "Interrupted module change could not be completed."
      fi
      ;;
    purge-*)
      app_was_running="$(maintenance_journal_value APP_WAS_RUNNING 2>/dev/null || true)"
      app_was_running="${app_was_running:-1}"
      [[ "${app_was_running}" == "0" || "${app_was_running}" == "1" ]] || \
        fail_with_code 1 "The maintenance journal has an invalid application state."
      if [[ "${app_was_running}" == "0" ]]; then
        clear_maintenance_journal
        printf 'Interrupted purge recovered; Monura remains stopped as it was before the operation.\n' >&2
      elif start_monura; then
        clear_maintenance_journal
        printf 'Application traffic restored. The purge command will safely re-plan.\n' >&2
      else
        fail_with_code 1 "Could not recover Monura after the interrupted purge."
      fi
      ;;
    *)
      print_maintenance_journal_status || true
      fail_with_code 1 "Another interrupted maintenance operation must be recovered before changing modules."
      ;;
  esac
}

change_modules() {
  local action="$1"
  shift
  local requested_modules
  local target_modules
  local previous_modules="${MONURA_ENABLED_MODULES}"

  (( $# > 0 )) || {
    usage >&2
    fail_with_code "${EXIT_USAGE}" "${action} requires at least one module."
  }
  requested_modules="$(normalize_module_arguments "$@")" || \
    fail_with_code "${EXIT_USAGE}" "Invalid module argument."

  case "${action}" in
    enable)
      target_modules="$(selection_after_enable "${previous_modules}" "${requested_modules}")" || \
        fail_with_code "${EXIT_USAGE}" "Could not compute the enabled module set."
      ;;
    disable)
      target_modules="$(selection_after_disable "${previous_modules}" "${requested_modules}")" || \
        fail_with_code "${EXIT_SAFETY}" "At least one top-level module must remain enabled."
      ;;
    *)
      fail_with_code "${EXIT_USAGE}" "Unknown module change ${action}."
      ;;
  esac

  if [[ "${target_modules}" == "${previous_modules}" ]]; then
    if (( MONURA_MODULE_CONFIG_WAS_MISSING )); then
      persist_enabled_modules "${previous_modules}"
      update_deployment_info
      printf 'Persisted legacy all-modules configuration; no container recreate was required.\n'
    else
      printf 'No change: enabled modules are already %s.\n' "${previous_modules}"
    fi
    return 0
  fi

  apply_module_selection "${action}" "${previous_modules}" "${target_modules}"
}

run_purge_plan() {
  local module_id="$1"
  compose run --rm --no-deps monura \
    node scripts/module-maintenance.mjs plan "${module_id}"
}

purge_cleanup() {
  local exit_code="$1"
  local recovery_succeeded=1
  trap - EXIT INT TERM

  if (( PURGE_APP_STOPPED && PURGE_APP_WAS_RUNNING )); then
    printf 'Restoring Monura application traffic...\n' >&2
    if start_monura >/dev/null 2>&1; then
      PURGE_APP_STOPPED=0
    else
      recovery_succeeded=0
      printf 'ERROR: Monura could not be restarted; inspect %s.\n' "${MAINTENANCE_JOURNAL_FILE}" >&2
    fi
  elif (( PURGE_APP_STOPPED )); then
    PURGE_APP_STOPPED=0
  fi
  if (( PURGE_CLEAR_JOURNAL_ON_RECOVERY && recovery_succeeded )); then
    clear_maintenance_journal
  fi
  release_maintenance_lock
  exit "${exit_code}"
}

purge_module() {
  local module_id=""
  local automation_confirmation=""
  local argument
  local preliminary_plan
  local final_plan
  local plan_hash
  local plan_empty
  local operation_id
  local result_file
  local backup_dir
  local confirmation
  local monura_running_id

  for argument in "$@"; do
    case "${argument}" in
      --confirm-purge-module-data=*)
        [[ -z "${automation_confirmation}" ]] || \
          fail_with_code "${EXIT_USAGE}" "The purge confirmation flag may be provided only once."
        automation_confirmation="${argument#*=}"
        ;;
      --*)
        fail_with_code "${EXIT_USAGE}" "Unknown purge option ${argument}."
        ;;
      *)
        [[ -z "${module_id}" ]] || \
          fail_with_code "${EXIT_USAGE}" "purge accepts exactly one module."
        module_id="${argument}"
        ;;
    esac
  done

  module_id="$(normalize_enabled_modules "${module_id}")" || \
    fail_with_code "${EXIT_USAGE}" "purge requires pantry, planning, budget, vehicles, or recipes."
  [[ "${module_id}" != *,* ]] || \
    fail_with_code "${EXIT_USAGE}" "purge accepts exactly one module."
  if module_selection_contains "${MONURA_ENABLED_MODULES}" "${module_id}"; then
    fail_with_code "${EXIT_SAFETY}" \
      "Disable ${module_id} before purging it. Normal disablement preserves all data."
  fi
  if [[ -n "${automation_confirmation}" && "${automation_confirmation}" != "${module_id}" ]]; then
    fail_with_code "${EXIT_SAFETY}" \
      "The automation confirmation must name the same module: --confirm-purge-module-data=${module_id}."
  fi
  if [[ -z "${automation_confirmation}" && ! -t 0 ]]; then
    fail_with_code "${EXIT_SAFETY}" \
      "Interactive purge requires a TTY; automation must use --confirm-purge-module-data=${module_id}."
  fi

  preliminary_plan="$(run_purge_plan "${module_id}")" || \
    fail_with_code 1 "Could not plan the ${module_id} purge. Is the current image up to date?"
  printf '%s\n' "${preliminary_plan}"
  printf 'DESTRUCTIVE SCOPE: %s data and documents in ALL HOUSEHOLDS. Core and other modules are retained.\n' "${module_id}"
  plan_empty="$(printf '%s\n' "${preliminary_plan}" | awk -F= '$1 == "MONURA_PURGE_PLAN_EMPTY" { print $2; exit }')"
  if [[ "${plan_empty}" == "true" ]]; then
    printf 'No %s schema or migration records exist; purge is already complete.\n' "${module_id}"
    return 0
  fi

  operation_id="purge-${module_id}-$(date -u +'%Y%m%dT%H%M%SZ')-$$"
  monura_running_id="$(compose ps --status running -q monura 2>/dev/null)" || \
    fail_with_code 1 "Could not determine whether Monura is currently running."
  [[ -n "${monura_running_id}" ]] && PURGE_APP_WAS_RUNNING=1
  write_maintenance_journal \
    "purge-${module_id}" prepared \
    "Rerun modules.sh purge ${module_id}; Monura will be restored to its previous state and the purge safely re-planned." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${PURGE_APP_WAS_RUNNING}"

  trap 'purge_cleanup "$?"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  PURGE_APP_STOPPED=1
  compose stop monura
  write_maintenance_journal \
    "purge-${module_id}" app-stopped \
    "Rerun modules.sh purge ${module_id}; the app will be recovered before a new backup and plan." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${PURGE_APP_WAS_RUNNING}"

  result_file="$(mktemp "${RUNTIME_DIR}/purge-backup-result.XXXXXX")"
  rm -f -- "${result_file}"
  if ! MONURA_MAINTENANCE_LOCK_HELD=1 \
    MONURA_BACKUP_REASON="module-purge:${module_id}" \
    MONURA_BACKUP_OPERATION_ID="${operation_id}" \
    MONURA_BACKUP_RESULT_FILE="${result_file}" \
    bash "${INSTALLATION_DIR}/backup.sh"; then
    fail_with_code 1 "Fresh backup failed; no module data was purged."
  fi
  [[ -s "${result_file}" ]] || fail_with_code 1 "Backup did not return a verified backup path."
  backup_dir="$(<"${result_file}")"
  rm -f -- "${result_file}"
  [[ -f "${backup_dir}/COMPLETE" ]] || fail_with_code 1 "Backup is missing its COMPLETE marker."
  write_maintenance_journal \
    "purge-${module_id}" backup-complete \
    "Verified backup: ${backup_dir}. Rerun purge to restore the app state and safely re-plan." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${PURGE_APP_WAS_RUNNING}" \
    "${backup_dir}"

  final_plan="$(run_purge_plan "${module_id}")" || \
    fail_with_code 1 "Could not rebuild the purge plan after backup."
  printf '\nFinal destructive plan after verified backup %s:\n%s\n' "${backup_dir}" "${final_plan}"
  plan_hash="$(printf '%s\n' "${final_plan}" | awk -F= '$1 == "MONURA_PURGE_PLAN_HASH" { print $2; exit }')"
  [[ "${plan_hash}" =~ ^[a-f0-9]{64}$ ]] || fail_with_code 1 "Purge plan did not return a valid hash."

  if [[ -z "${automation_confirmation}" ]]; then
    read -r -p "Type PURGE ${module_id} to permanently delete this module in ALL HOUSEHOLDS: " confirmation
    if [[ "${confirmation}" != "PURGE ${module_id}" ]]; then
      PURGE_CLEAR_JOURNAL_ON_RECOVERY=1
      fail_with_code "${EXIT_SAFETY}" "Purge cancelled; verified backup retained at ${backup_dir}."
    fi
  else
    printf 'Automation confirmation accepted for %s.\n' "${module_id}"
  fi

  write_maintenance_journal \
    "purge-${module_id}" confirmed \
    "Purge was confirmed with backup ${backup_dir}; rerun to recover the prior app state if interrupted." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${PURGE_APP_WAS_RUNNING}" \
    "${backup_dir}"
  compose run --rm --no-deps monura \
    node scripts/module-maintenance.mjs apply "${module_id}" "${plan_hash}"
  write_maintenance_journal \
    "purge-${module_id}" purge-applied \
    "Purge committed; restore the prior Monura state and verify modules. Backup: ${backup_dir}." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}" "${PURGE_APP_WAS_RUNNING}" \
    "${backup_dir}"

  if (( PURGE_APP_WAS_RUNNING )); then
    start_monura
  else
    printf 'Monura was stopped before purge and remains stopped.\n'
  fi
  PURGE_APP_STOPPED=0
  clear_maintenance_journal
  trap - EXIT INT TERM
  release_maintenance_lock
  printf 'Purge completed for %s. Verified backup: %s\n' "${module_id}" "${backup_dir}"
}

main() {
  local command="${1:-}"
  shift || true

  case "${command}" in
    -h | --help | help)
      usage
      return 0
      ;;
    list | enable | disable | purge)
      ;;
    *)
      usage >&2
      fail_with_code "${EXIT_USAGE}" "Unknown command ${command:-<missing>}."
      ;;
  esac

  load_runtime

  case "${command}" in
    list)
      if (( $# == 0 )); then
        list_modules 0
      elif (( $# == 1 )) && [[ "$1" == "--json" ]]; then
        list_modules 1
      else
        usage >&2
        fail_with_code "${EXIT_USAGE}" "list accepts only the optional --json flag."
      fi
      ;;
    enable | disable)
      require_command docker
      trap release_maintenance_lock EXIT
      trap 'exit 130' INT
      trap 'exit 143' TERM
      acquire_maintenance_lock "modules-${command}"
      load_runtime
      recover_pending_operation
      change_modules "${command}" "$@"
      clear_maintenance_journal
      release_maintenance_lock
      trap - EXIT INT TERM
      ;;
    purge)
      require_command docker
      trap release_maintenance_lock EXIT
      trap 'exit 130' INT
      trap 'exit 143' TERM
      acquire_maintenance_lock modules-purge
      load_runtime
      recover_pending_operation
      if (( MONURA_MODULE_CONFIG_WAS_MISSING )); then
        persist_enabled_modules "${MONURA_ENABLED_MODULES}"
        update_deployment_info
      fi
      purge_module "$@"
      ;;
  esac
}

if [[ "${MONURA_MODULES_SOURCE_ONLY:-0}" != "1" ]]; then
  main "$@"
fi
