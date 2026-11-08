#!/usr/bin/env bash
# shellcheck disable=SC2034 # Shared paths are consumed by scripts that source this file.

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "${INSTALLATION_DIR}/.." && pwd)"
DEFAULT_RUNTIME_DIR="${INSTALLATION_DIR}/.runtime"
RUNTIME_POINTER_FILE="${DEFAULT_RUNTIME_DIR}/deployment.env"
RUNTIME_DIR="${DEFAULT_RUNTIME_DIR}"
ENV_FILE="${RUNTIME_DIR}/compose.env"
INFO_FILE="${RUNTIME_DIR}/deployment-info.txt"
CREDENTIALS_FILE="${RUNTIME_DIR}/initial-credentials.txt"
COMPOSE_FILE=""
PROJECT_NAME="monura-production"
MONURA_ALL_MODULES="pantry,planning,budget,vehicles,recipes"
MONURA_INSTALL_DEFAULT_MODULES="pantry,planning,budget,vehicles"
MONURA_LEGACY_DEFAULT_MODULES="pantry,planning,budget"
MONURA_MODULE_CONFIG_WAS_MISSING=0

declare -a MONURA_MODULE_IDS=(pantry planning budget vehicles recipes)

COMPOSE_ARGS=()
MAINTENANCE_LOCK_FILE="${RUNTIME_DIR}/maintenance.lock"
MAINTENANCE_LOCK_DIR="${MAINTENANCE_LOCK_FILE}.d"
MAINTENANCE_JOURNAL_FILE="${RUNTIME_DIR}/maintenance-journal.env"
MAINTENANCE_LOCK_OWNED=0
MAINTENANCE_LOCK_OWNER_TOKEN=""
MAINTENANCE_LOCK_OPERATION=""
MONURA_MAINTENANCE_LOCK_HELD="${MONURA_MAINTENANCE_LOCK_HELD:-0}"
MONURA_MAINTENANCE_LOCK_TOKEN="${MONURA_MAINTENANCE_LOCK_TOKEN:-}"

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

normalize_enabled_modules() {
  local raw_value="${1-}"
  local token
  local module_id
  local index
  local -a tokens=()
  local -a normalized=()
  local -A selected=()

  # Appending a sentinel preserves a trailing empty comma token when Bash splits the value.
  IFS=',' read -r -a tokens <<<"${raw_value},__monura_module_end__"
  for ((index = 0; index < ${#tokens[@]} - 1; index += 1)); do
    token="${tokens[index]}"
    token="${token#"${token%%[![:space:]]*}"}"
    token="${token%"${token##*[![:space:]]}"}"
    token="${token,,}"

    if [[ -z "${token}" ]]; then
      printf 'Invalid MONURA_ENABLED_MODULES: the selection and every comma-separated module name must be non-empty.\n' >&2
      return 1
    fi

    case "${token}" in
      pantry | planning | budget | vehicles | recipes)
        selected["${token}"]=1
        ;;
      *)
        printf 'Invalid MONURA_ENABLED_MODULES: unknown module "%s". Expected one or more of: %s.\n' \
          "${token}" "${MONURA_ALL_MODULES}" >&2
        return 1
        ;;
    esac
  done

  for module_id in "${MONURA_MODULE_IDS[@]}"; do
    if [[ -n "${selected[${module_id}]:-}" ]]; then
      normalized+=("${module_id}")
    fi
  done

  if (( ${#normalized[@]} == 0 )); then
    printf 'Invalid MONURA_ENABLED_MODULES: select at least one module.\n' >&2
    return 1
  fi

  local IFS=,
  printf '%s\n' "${normalized[*]}"
}

module_selection_contains() {
  local selection="$1"
  local module_id="$2"
  [[ ",${selection}," == *",${module_id},"* ]]
}

module_integration_status() {
  local selection="$1"
  if module_selection_contains "${selection}" pantry && module_selection_contains "${selection}" planning; then
    printf 'enabled\n'
  else
    printf 'disabled\n'
  fi
}

set_runtime_paths() {
  RUNTIME_DIR="$1"

  if [[ "${RUNTIME_DIR}" == "${DEFAULT_RUNTIME_DIR}" ]]; then
    ENV_FILE="${RUNTIME_DIR}/compose.env"
    COMPOSE_FILE=""
  else
    ENV_FILE="${RUNTIME_DIR}/.env"
    COMPOSE_FILE="${RUNTIME_DIR}/compose.yml"
  fi

  INFO_FILE="${RUNTIME_DIR}/deployment-info.txt"
  CREDENTIALS_FILE="${RUNTIME_DIR}/initial-credentials.txt"
  MAINTENANCE_LOCK_FILE="${RUNTIME_DIR}/maintenance.lock"
  MAINTENANCE_LOCK_DIR="${MAINTENANCE_LOCK_FILE}.d"
  MAINTENANCE_JOURNAL_FILE="${RUNTIME_DIR}/maintenance-journal.env"
}

resolve_runtime_paths() {
  set_runtime_paths "${DEFAULT_RUNTIME_DIR}"

  if [[ -f "${RUNTIME_POINTER_FILE}" ]]; then
    # shellcheck disable=SC1090
    source "${RUNTIME_POINTER_FILE}"
    [[ -n "${MONURA_DEPLOYMENT_DIR:-}" ]] || die "Invalid deployment pointer in ${RUNTIME_POINTER_FILE}."
    set_runtime_paths "${MONURA_DEPLOYMENT_DIR}"
  fi
}

load_runtime() {
  local raw_enabled_modules
  local normalized_enabled_modules

  resolve_runtime_paths
  [[ -f "${ENV_FILE}" ]] || die "No installation configuration found. Run ${INSTALLATION_DIR}/install.sh first."

  # The deployment file is authoritative. Do not let a caller-provided value fill a missing
  # legacy setting; absence in that file must retain the pre-Vehicles module set.
  unset MONURA_ENABLED_MODULES
  set -a
  # The installer creates this file from validated values and generated hexadecimal passwords.
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a

  if [[ -v MONURA_ENABLED_MODULES ]]; then
    MONURA_MODULE_CONFIG_WAS_MISSING=0
    raw_enabled_modules="${MONURA_ENABLED_MODULES}"
  else
    MONURA_MODULE_CONFIG_WAS_MISSING=1
    raw_enabled_modules="${MONURA_LEGACY_DEFAULT_MODULES}"
  fi

  normalized_enabled_modules="$(normalize_enabled_modules "${raw_enabled_modules}")" || \
    die "Invalid module configuration in ${ENV_FILE}."
  MONURA_ENABLED_MODULES="${normalized_enabled_modules}"
  export MONURA_ENABLED_MODULES

  if [[ -n "${COMPOSE_FILE}" && -f "${COMPOSE_FILE}" ]]; then
    COMPOSE_ARGS=(
      --project-name "${PROJECT_NAME}"
      --env-file "${ENV_FILE}"
      -f "${COMPOSE_FILE}"
    )
  else
    COMPOSE_ARGS=(
      --project-name "${PROJECT_NAME}"
      --env-file "${ENV_FILE}"
      -f "${INSTALLATION_DIR}/compose.production.yml"
    )

    case "${PROXY_MODE:-}" in
      host)
        COMPOSE_ARGS+=(-f "${INSTALLATION_DIR}/compose.host-proxy.yml")
        ;;
      docker)
        COMPOSE_ARGS+=(-f "${INSTALLATION_DIR}/compose.docker-proxy.yml")
        ;;
      *)
        die "Invalid PROXY_MODE in ${ENV_FILE}. Run install.sh again after removing installation/.runtime."
        ;;
    esac
  fi

  [[ -f "${INSTALLATION_DIR}/compose.modules.yml" ]] || \
    die "Missing ${INSTALLATION_DIR}/compose.modules.yml."
  COMPOSE_ARGS+=(-f "${INSTALLATION_DIR}/compose.modules.yml")
}

persist_enabled_modules() {
  local raw_value="${1-${MONURA_ENABLED_MODULES-}}"
  local normalized_value
  local temporary_file

  [[ -f "${ENV_FILE}" ]] || die "No installation configuration found at ${ENV_FILE}."
  normalized_value="$(normalize_enabled_modules "${raw_value}")" || \
    die "Refusing to persist an invalid module selection."
  temporary_file="$(mktemp "${ENV_FILE}.modules.XXXXXX")" || \
    die "Could not create a temporary module configuration file."

  if ! awk -v replacement="MONURA_ENABLED_MODULES=${normalized_value}" '
    BEGIN { written = 0 }
    /^[[:space:]]*(export[[:space:]]+)?MONURA_ENABLED_MODULES[[:space:]]*=/ {
      if (!written) {
        print replacement
        written = 1
      }
      next
    }
    { print }
    END {
      if (!written) {
        print replacement
      }
    }
  ' "${ENV_FILE}" >"${temporary_file}"; then
    rm -f -- "${temporary_file}"
    die "Could not update ${ENV_FILE}."
  fi

  chmod 600 "${temporary_file}" || {
    rm -f -- "${temporary_file}"
    die "Could not protect the updated deployment environment."
  }
  mv -f -- "${temporary_file}" "${ENV_FILE}" || {
    rm -f -- "${temporary_file}"
    die "Could not atomically replace ${ENV_FILE}."
  }

  MONURA_ENABLED_MODULES="${normalized_value}"
  MONURA_MODULE_CONFIG_WAS_MISSING=0
  export MONURA_ENABLED_MODULES
}

acquire_maintenance_lock() {
  local operation="${1:-maintenance}"
  local existing_pid=""
  local owner_file="${MAINTENANCE_LOCK_DIR}/owner.env"
  local owner_temporary_file
  local started_at

  [[ "${operation}" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "Invalid maintenance operation name."
  (( MAINTENANCE_LOCK_OWNED == 0 )) || die "A maintenance lock is already held by this process."
  mkdir -p "${RUNTIME_DIR}"

  if ! mkdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null; then
    if [[ ! -f "${owner_file}" ]]; then
      die "The maintenance lock has no owner metadata: ${MAINTENANCE_LOCK_DIR}. Verify that no operation is running, then remove this directory."
    fi
    existing_pid="$(awk -F= '$1 == "PID" { print $2; exit }' "${owner_file}")"
    if [[ "${existing_pid}" =~ ^[1-9][0-9]*$ ]] && kill -0 "${existing_pid}" 2>/dev/null; then
      die "Another Monura maintenance operation is already running (PID ${existing_pid})."
    fi

    printf 'Recovering stale maintenance lock from PID %s.\n' "${existing_pid:-unknown}" >&2
    rm -f -- "${owner_file}"
    rmdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null || \
      die "Could not remove stale maintenance lock: ${MAINTENANCE_LOCK_DIR}"
    mkdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null || \
      die "Another Monura maintenance operation acquired the lock first."
  fi

  MAINTENANCE_LOCK_OWNED=1
  MAINTENANCE_LOCK_OPERATION="${operation}"
  MAINTENANCE_LOCK_OWNER_TOKEN="$$-$(date -u +'%Y%m%dT%H%M%SZ')-${RANDOM}"
  started_at="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  chmod 700 "${MAINTENANCE_LOCK_DIR}" || {
    rmdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null || true
    MAINTENANCE_LOCK_OWNED=0
    die "Could not protect the maintenance lock directory."
  }
  owner_temporary_file="${owner_file}.tmp.$$"
  if ! {
    printf 'PID=%s\n' "$$"
    printf 'TOKEN=%s\n' "${MAINTENANCE_LOCK_OWNER_TOKEN}"
    printf 'OPERATION=%s\n' "${operation}"
    printf 'STARTED_AT=%s\n' "${started_at}"
  } >"${owner_temporary_file}" || \
    ! chmod 600 "${owner_temporary_file}" || \
    ! mv -f -- "${owner_temporary_file}" "${owner_file}"; then
    rm -f -- "${owner_temporary_file}" "${owner_file}"
    rmdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null || true
    MAINTENANCE_LOCK_OWNED=0
    MAINTENANCE_LOCK_OWNER_TOKEN=""
    MAINTENANCE_LOCK_OPERATION=""
    die "Could not publish maintenance lock ownership."
  fi

  MONURA_MAINTENANCE_LOCK_HELD=1
  MONURA_MAINTENANCE_LOCK_TOKEN="${MAINTENANCE_LOCK_OWNER_TOKEN}"
  export MONURA_MAINTENANCE_LOCK_HELD MONURA_MAINTENANCE_LOCK_TOKEN
}

validate_inherited_maintenance_lock() {
  local owner_file="${MAINTENANCE_LOCK_DIR}/owner.env"
  local recorded_token=""

  [[ "${MONURA_MAINTENANCE_LOCK_HELD:-0}" == "1" ]] || \
    die "No inherited maintenance lock was declared."
  [[ -n "${MONURA_MAINTENANCE_LOCK_TOKEN:-}" && -f "${owner_file}" ]] || \
    die "The inherited maintenance lock has no verifiable owner token."
  recorded_token="$(awk -F= '$1 == "TOKEN" { print $2; exit }' "${owner_file}")"
  [[ -n "${recorded_token}" && "${recorded_token}" == "${MONURA_MAINTENANCE_LOCK_TOKEN}" ]] || \
    die "The inherited maintenance lock token does not match the active owner."
}

release_maintenance_lock() {
  local owner_file="${MAINTENANCE_LOCK_DIR}/owner.env"
  local recorded_token=""

  if (( MAINTENANCE_LOCK_OWNED == 0 )); then
    return 0
  fi

  if [[ -f "${owner_file}" ]]; then
    recorded_token="$(awk -F= '$1 == "TOKEN" { print $2; exit }' "${owner_file}")"
  fi
  if [[ -n "${recorded_token}" && "${recorded_token}" != "${MAINTENANCE_LOCK_OWNER_TOKEN}" ]]; then
    printf 'WARNING: Refusing to release a maintenance lock owned by another process.\n' >&2
  else
    rm -f -- "${owner_file}" "${owner_file}.tmp.$$"
    rmdir -- "${MAINTENANCE_LOCK_DIR}" 2>/dev/null || \
      printf 'WARNING: Could not remove maintenance lock directory: %s\n' \
        "${MAINTENANCE_LOCK_DIR}" >&2
  fi

  MAINTENANCE_LOCK_OWNED=0
  MAINTENANCE_LOCK_OWNER_TOKEN=""
  MAINTENANCE_LOCK_OPERATION=""
  MONURA_MAINTENANCE_LOCK_HELD=0
  MONURA_MAINTENANCE_LOCK_TOKEN=""
  export MONURA_MAINTENANCE_LOCK_HELD MONURA_MAINTENANCE_LOCK_TOKEN
}

maintenance_journal_value() {
  local key="$1"
  [[ "${key}" =~ ^[A-Z][A-Z0-9_]*$ ]] || return 1
  [[ -f "${MAINTENANCE_JOURNAL_FILE}" ]] || return 1
  awk -v expected_key="${key}" '
    index($0, expected_key "=") == 1 {
      print substr($0, length(expected_key) + 2)
      exit
    }
  ' "${MAINTENANCE_JOURNAL_FILE}"
}

write_maintenance_journal() {
  local operation="$1"
  local stage="$2"
  local recovery="$3"
  local previous_modules="${4:-${MONURA_ENABLED_MODULES}}"
  local target_modules="${5:-${MONURA_ENABLED_MODULES}}"
  local app_was_running="${6:-}"
  local backup_dir="${7:-}"
  local started_at
  local existing_operation
  local updated_at
  local temporary_file

  [[ "${operation}" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "Invalid maintenance journal operation."
  [[ "${stage}" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "Invalid maintenance journal stage."
  [[ "${recovery}" != *$'\n'* && "${recovery}" != *$'\r'* ]] || \
    die "Invalid maintenance recovery message."
  [[ -z "${app_was_running}" || "${app_was_running}" == "0" || "${app_was_running}" == "1" ]] || \
    die "Invalid application state for the maintenance journal."
  [[ "${backup_dir}" != *$'\n'* && "${backup_dir}" != *$'\r'* ]] || \
    die "Invalid backup path for the maintenance journal."
  previous_modules="$(normalize_enabled_modules "${previous_modules}")" || \
    die "Invalid previous module selection for the maintenance journal."
  target_modules="$(normalize_enabled_modules "${target_modules}")" || \
    die "Invalid target module selection for the maintenance journal."

  existing_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
  if [[ "${existing_operation}" == "${operation}" ]]; then
    started_at="$(maintenance_journal_value STARTED_AT 2>/dev/null || true)"
  else
    started_at=""
  fi
  started_at="${started_at:-$(date -u +'%Y-%m-%dT%H:%M:%SZ')}"
  updated_at="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
  temporary_file="$(mktemp "${MAINTENANCE_JOURNAL_FILE}.XXXXXX")" || \
    die "Could not create a maintenance journal."

  {
    printf 'OPERATION=%s\n' "${operation}"
    printf 'STAGE=%s\n' "${stage}"
    printf 'STARTED_AT=%s\n' "${started_at}"
    printf 'UPDATED_AT=%s\n' "${updated_at}"
    printf 'PREVIOUS_MODULES=%s\n' "${previous_modules}"
    printf 'TARGET_MODULES=%s\n' "${target_modules}"
    if [[ -n "${app_was_running}" ]]; then
      printf 'APP_WAS_RUNNING=%s\n' "${app_was_running}"
    fi
    if [[ -n "${backup_dir}" ]]; then
      printf 'BACKUP_DIR=%s\n' "${backup_dir}"
    fi
    printf 'RECOVERY=%s\n' "${recovery}"
  } >"${temporary_file}"

  chmod 600 "${temporary_file}" || {
    rm -f -- "${temporary_file}"
    die "Could not protect the maintenance journal."
  }
  mv -f -- "${temporary_file}" "${MAINTENANCE_JOURNAL_FILE}" || {
    rm -f -- "${temporary_file}"
    die "Could not publish the maintenance journal."
  }
}

clear_maintenance_journal() {
  rm -f -- "${MAINTENANCE_JOURNAL_FILE}"
}

print_maintenance_journal_status() {
  local key
  local value

  if [[ ! -s "${MAINTENANCE_JOURNAL_FILE}" ]]; then
    printf 'Pending operation: none\n'
    return 0
  fi

  printf 'Pending operation: ATTENTION REQUIRED\n'
  printf 'Journal:           %s\n' "${MAINTENANCE_JOURNAL_FILE}"
  for key in OPERATION STAGE STARTED_AT UPDATED_AT PREVIOUS_MODULES TARGET_MODULES APP_WAS_RUNNING BACKUP_DIR RECOVERY; do
    value="$(maintenance_journal_value "${key}" 2>/dev/null || true)"
    printf '%-18s %s\n' "${key}:" "${value:-<missing>}"
  done
  return 1
}

update_deployment_info() {
  local bind_address="${MONURA_BIND_ADDRESS:-127.0.0.1}"
  local proxy_target_host="${bind_address}"
  local normalized_modules
  local integration_status
  local compose_file_display
  local temporary_file

  normalized_modules="$(normalize_enabled_modules "${MONURA_ENABLED_MODULES}")" || \
    die "Refusing to write deployment information for an invalid module selection."
  integration_status="$(module_integration_status "${normalized_modules}")"
  compose_file_display="${COMPOSE_FILE:-${INSTALLATION_DIR}/compose.production.yml}"

  if [[ "${bind_address}" == "0.0.0.0" ]]; then
    proxy_target_host="<this-server-address>"
  fi

  temporary_file="$(mktemp "${INFO_FILE}.XXXXXX")" || \
    die "Could not create deployment information."
  {
    printf 'MONURA PRODUCTION DEPLOYMENT\n'
    printf '============================\n\n'
    printf 'This file intentionally contains no usernames or passwords.\n\n'
    printf 'Public URLs\n'
    printf '%s\n' '-----------'
    printf 'Monura:        https://%s\n' "${MONURA_APP_DOMAIN}"
    printf 'Login:        https://%s\n' "${MONURA_AUTH_DOMAIN}"
    printf 'Keycloak UI:  https://%s/admin/\n' "${MONURA_AUTH_DOMAIN}"
    printf 'Health check: https://%s/api/health\n\n' "${MONURA_APP_DOMAIN}"
    printf 'Modules\n'
    printf '%s\n' '-------'
    printf 'Enabled:                    %s\n' "${normalized_modules}"
    printf 'Pantry planning integration: %s\n' "${integration_status}"
    printf 'Manage:                     bash %s/modules.sh list\n\n' "${INSTALLATION_DIR}"
    printf 'Proxy configuration\n'
    printf '%s\n' '-------------------'

    if [[ "${PROXY_MODE}" == "host" ]]; then
      printf 'Mode:          Published host ports\n'
      printf 'Bind address:  %s\n' "${bind_address}"
      printf 'Monura target: http://%s:%s\n' "${proxy_target_host}" "${MONURA_APP_PORT}"
      printf 'Login target:  http://%s:%s\n' "${proxy_target_host}" "${MONURA_AUTH_PORT}"
      printf 'Local Nginx file, if Nginx is installed on this host: %s\n\n' "${RUNTIME_DIR}/nginx-monura.conf"
    else
      printf 'Mode:          Nginx/Nginx Proxy Manager in Docker\n'
      printf 'Docker network: %s\n' "${MONURA_PROXY_NETWORK}"
      printf 'Monura target:  http://monura-production-app:8000\n'
      printf 'Login target:   http://monura-production-keycloak:8080\n\n'
    fi

    printf 'Installation\n'
    printf '%s\n' '------------'
    printf 'Project directory: %s\n' "${PROJECT_DIR}"
    printf 'Docker base directory: %s\n' "${MONURA_DOCKER_ROOT:-<not recorded>}"
    printf 'Compose directory: %s\n' "${RUNTIME_DIR}"
    printf 'Compose file:      %s\n' "${compose_file_display}"
    printf 'Status:            bash %s/status.sh\n' "${INSTALLATION_DIR}"
    printf 'Modules:           bash %s/modules.sh list\n' "${INSTALLATION_DIR}"
    printf 'Update:            bash %s/update.sh\n' "${INSTALLATION_DIR}"
    printf 'Backup:            bash %s/backup.sh\n' "${INSTALLATION_DIR}"
    printf 'Maintenance journal: %s\n' "${MAINTENANCE_JOURNAL_FILE}"
    printf 'Private initial credentials: %s\n\n' "${CREDENTIALS_FILE}"
    printf 'Local compose commands:\n'
    printf '  cd %s\n' "${RUNTIME_DIR}"
    printf '  docker compose ps\n\n'
    printf 'Only ports 22, 80, and 443 should be publicly reachable through the server firewall.\n'
    printf 'If Nginx runs on another host, allow the Monura and Keycloak published ports only from that proxy host.\n'
    printf 'Both public domains must use valid HTTPS certificates before login.\n'
  } >"${temporary_file}"

  chmod 600 "${temporary_file}" || {
    rm -f -- "${temporary_file}"
    die "Could not protect the deployment information."
  }
  mv -f -- "${temporary_file}" "${INFO_FILE}" || {
    rm -f -- "${temporary_file}"
    die "Could not publish the deployment information."
  }
}

compose() {
  docker compose "${COMPOSE_ARGS[@]}" "$@"
}

verify_enabled_module_databases() {
  printf 'Verifying enabled module databases and migrations...\n'
  compose exec -T monura node scripts/module-maintenance.mjs verify
}

verify_configured_module_databases() {
  printf 'Preparing and verifying configured module databases...\n'
  compose run --rm --no-deps monura node scripts/module-maintenance.mjs verify
}

wait_for_service() {
  local service="$1"
  local maximum_seconds="${2:-180}"
  local started_at
  local container_id
  local status

  started_at="$(date +%s)"
  printf 'Waiting for %s' "${service}"

  while (( "$(date +%s)" - started_at < maximum_seconds )); do
    container_id="$(compose ps -q "${service}" 2>/dev/null || true)"
    if [[ -n "${container_id}" ]]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container_id}" 2>/dev/null || true)"
      if [[ "${status}" == "healthy" || "${status}" == "running" ]]; then
        printf ' ready\n'
        return 0
      fi
      if [[ "${status}" == "unhealthy" || "${status}" == "exited" || "${status}" == "dead" ]]; then
        printf '\n'
        compose logs --tail 100 "${service}" || true
        die "${service} failed to start."
      fi
    fi

    printf '.'
    sleep 3
  done

  printf '\n'
  compose logs --tail 100 "${service}" || true
  die "Timed out waiting for ${service}."
}

wait_for_keycloak_realm() {
  local maximum_seconds="${1:-240}"
  local started_at

  started_at="$(date +%s)"
  printf 'Waiting for the Keycloak realm'

  while (( "$(date +%s)" - started_at < maximum_seconds )); do
    if compose run --rm --no-deps monura node -e \
      "fetch('http://keycloak:8080/realms/monura/.well-known/openid-configuration').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" \
      >/dev/null 2>&1; then
      printf ' ready\n'
      return 0
    fi

    if ! compose ps --status running keycloak | grep -q keycloak; then
      printf '\n'
      compose logs --tail 100 keycloak || true
      die "Keycloak stopped before the realm became ready."
    fi

    printf '.'
    sleep 4
  done

  printf '\n'
  compose logs --tail 100 keycloak || true
  die "Timed out waiting for the Keycloak realm."
}
