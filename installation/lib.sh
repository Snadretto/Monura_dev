#!/usr/bin/env bash
# shellcheck disable=SC2034 # Shared paths are consumed by scripts that source this file.

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "${INSTALLATION_DIR}/.." && pwd)"
RUNTIME_DIR="${INSTALLATION_DIR}/.runtime"
ENV_FILE="${RUNTIME_DIR}/compose.env"
INFO_FILE="${RUNTIME_DIR}/deployment-info.txt"
CREDENTIALS_FILE="${RUNTIME_DIR}/initial-credentials.txt"
PROJECT_NAME="monura-production"

COMPOSE_ARGS=()

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

load_runtime() {
  [[ -f "${ENV_FILE}" ]] || die "No installation configuration found. Run ${INSTALLATION_DIR}/install.sh first."

  set -a
  # The installer creates this file from validated values and generated hexadecimal passwords.
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a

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
}

compose() {
  docker compose "${COMPOSE_ARGS[@]}" "$@"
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
    if compose exec -T monura node -e \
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
