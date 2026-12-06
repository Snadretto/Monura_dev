#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

INSTALL_MODULE_SELECTION=""
INSTALL_MODULE_SELECTION_PROVIDED=0

prompt_value() {
  local variable_name="$1"
  local message="$2"
  local default_value="${3:-}"
  local input_value=""

  if [[ -n "${default_value}" ]]; then
    read -r -p "${message} [${default_value}]: " input_value
    input_value="${input_value:-${default_value}}"
  else
    read -r -p "${message}: " input_value
  fi

  printf -v "${variable_name}" '%s' "${input_value}"
}

prompt_yes_no() {
  local message="$1"
  local default_answer="${2:-yes}"
  local answer
  local hint="[Y/n]"

  [[ "${default_answer}" == "no" ]] && hint="[y/N]"
  read -r -p "${message} ${hint}: " answer
  answer="${answer,,}"

  if [[ -z "${answer}" ]]; then
    [[ "${default_answer}" == "yes" ]]
    return
  fi

  [[ "${answer}" == "y" || "${answer}" == "yes" ]]
}

print_usage() {
  printf 'Usage: %s [--modules <comma-separated modules>]\n' "${INSTALLATION_DIR}/install.sh"
  printf 'Modules: pantry, planning, budget, vehicles, recipes. At least one module must be selected.\n'
}

parse_install_arguments() {
  local raw_modules

  while (( $# > 0 )); do
    case "$1" in
      --modules)
        (( $# >= 2 )) || die "--modules requires a comma-separated value."
        (( INSTALL_MODULE_SELECTION_PROVIDED == 0 )) || die "--modules may be supplied only once."
        raw_modules="$2"
        INSTALL_MODULE_SELECTION="$(normalize_enabled_modules "${raw_modules}")" || \
          die "Invalid --modules selection."
        INSTALL_MODULE_SELECTION_PROVIDED=1
        shift 2
        ;;
      --modules=*)
        (( INSTALL_MODULE_SELECTION_PROVIDED == 0 )) || die "--modules may be supplied only once."
        raw_modules="${1#--modules=}"
        INSTALL_MODULE_SELECTION="$(normalize_enabled_modules "${raw_modules}")" || \
          die "Invalid --modules selection."
        INSTALL_MODULE_SELECTION_PROVIDED=1
        shift
        ;;
      -h | --help)
        print_usage
        exit 0
        ;;
      *)
        print_usage >&2
        die "Unknown installer argument: $1"
        ;;
    esac
  done
}

ask_enabled_modules() {
  local raw_modules
  local normalized_modules

  printf '\nApplication modules\n'
  printf '%s\n' '-------------------'
  printf 'Available modules: pantry, planning, budget, vehicles, recipes.\n'
  while true; do
    prompt_value raw_modules "Enabled modules (comma-separated)" "${MONURA_INSTALL_DEFAULT_MODULES}"
    if normalized_modules="$(normalize_enabled_modules "${raw_modules}")"; then
      MONURA_ENABLED_MODULES="${normalized_modules}"
      export MONURA_ENABLED_MODULES
      return
    fi
    printf 'Select at least one valid module and try again.\n'
  done
}

validate_domain() {
  local value="$1"
  [[ "${value}" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

ask_domain() {
  local variable_name="$1"
  local message="$2"
  local value

  while true; do
    prompt_value value "${message}"
    value="${value,,}"
    value="${value%.}"

    if [[ "${value}" == *"://"* || "${value}" == */* ]]; then
      printf 'Enter only the domain, without https:// or a path.\n'
    elif validate_domain "${value}"; then
      printf -v "${variable_name}" '%s' "${value}"
      return
    else
      printf 'That does not look like a complete public domain. Example: monura.example.com\n'
    fi
  done
}

ask_username() {
  local variable_name="$1"
  local message="$2"
  local default_value="$3"
  local value

  while true; do
    prompt_value value "${message}" "${default_value}"
    if [[ "${value}" =~ ^[A-Za-z0-9._-]{3,64}$ ]]; then
      printf -v "${variable_name}" '%s' "${value}"
      return
    fi
    printf 'Use 3-64 letters, numbers, dots, underscores, or hyphens.\n'
  done
}

ask_email() {
  local variable_name="$1"
  local message="$2"
  local value

  while true; do
    prompt_value value "${message}"
    if [[ "${value}" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$ ]]; then
      printf -v "${variable_name}" '%s' "${value}"
      return
    fi
    printf 'Enter a complete email address.\n'
  done
}

ask_port() {
  local variable_name="$1"
  local message="$2"
  local default_value="$3"
  local value

  while true; do
    prompt_value value "${message}" "${default_value}"
    if [[ "${value}" =~ ^[0-9]+$ ]] && (( value >= 1024 && value <= 65535 )); then
      printf -v "${variable_name}" '%s' "${value}"
      return
    fi
    printf 'Enter a port number between 1024 and 65535.\n'
  done
}

is_ipv4_address() {
  local value="$1"
  local octet
  local -a octets

  IFS=. read -r -a octets <<<"${value}"
  [[ "${#octets[@]}" -eq 4 ]] || return 1

  for octet in "${octets[@]}"; do
    [[ "${octet}" =~ ^[0-9]+$ ]] || return 1
    (( 10#${octet} >= 0 && 10#${octet} <= 255 )) || return 1
  done
}

ask_bind_address() {
  local variable_name="$1"
  local message="$2"
  local default_value="$3"
  local value

  while true; do
    prompt_value value "${message}" "${default_value}"
    if is_ipv4_address "${value}"; then
      printf -v "${variable_name}" '%s' "${value}"
      return
    fi
    printf 'Enter 127.0.0.1, 0.0.0.0, or a specific IPv4 address.\n'
  done
}

ask_docker_root() {
  local value
  local deployment_dir

  while true; do
    prompt_value value "Docker base directory" "/srv/docker"
    while [[ "${value}" != "/" && "${value}" == */ ]]; do
      value="${value%/}"
    done

    if [[ "${value}" != /* ]]; then
      printf 'Enter an absolute path, for example /srv/docker.\n'
    elif [[ "${value}" =~ [[:space:]] ]]; then
      printf 'Use a path without spaces.\n'
    elif [[ "${value}" == "/" ]]; then
      printf 'Use a dedicated Docker base directory, not the filesystem root.\n'
    elif [[ "${value}" == "${DEFAULT_RUNTIME_DIR}" ]]; then
      printf 'Use a dedicated Docker base directory outside installation/.runtime.\n'
    elif [[ -e "${value}" && ! -d "${value}" ]]; then
      printf 'That path exists but is not a directory.\n'
    else
      deployment_dir="${value}/compose/monura"
      if [[ -d "${deployment_dir}" ]] && [[ -n "$(find "${deployment_dir}" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]]; then
        if prompt_yes_no "Monura compose directory ${deployment_dir} is not empty. Write Monura files there anyway?" "no"; then
          MONURA_DOCKER_ROOT="${value}"
          MONURA_DEPLOYMENT_DIR="${deployment_dir}"
          return
        fi
      else
        MONURA_DOCKER_ROOT="${value}"
        MONURA_DEPLOYMENT_DIR="${deployment_dir}"
        return
      fi
    fi
  done
}

generate_password() {
  openssl rand -hex 24
}

write_host_nginx_config() {
  local target_file="${RUNTIME_DIR}/nginx-monura.conf"
  local temporary_file

  temporary_file="$(mktemp "${target_file}.XXXXXX")" || \
    die "Could not create the temporary Nginx configuration."
  cat >"${temporary_file}" <<EOF
# Generated by Monura installation/install.sh.
# TLS certificates and HTTPS redirects remain managed by the existing Nginx proxy.

server {
    listen 80;
    listen [::]:80;
    server_name ${MONURA_APP_DOMAIN};

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location / {
        proxy_pass http://127.0.0.1:${MONURA_APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Port \$server_port;
    }
}

server {
    listen 80;
    listen [::]:80;
    server_name ${MONURA_AUTH_DOMAIN};

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "no-referrer" always;

    location / {
        proxy_pass http://127.0.0.1:${MONURA_AUTH_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Port \$server_port;
    }
}
EOF
  publish_generated_file "${temporary_file}" "${target_file}"
}

write_credentials() {
  local temporary_file

  temporary_file="$(mktemp "${CREDENTIALS_FILE}.XXXXXX")" || \
    die "Could not create the temporary credentials file."
  cat >"${temporary_file}" <<EOF
MONURA INITIAL CREDENTIALS - PRIVATE
====================================

Save these credentials in a password manager. This file is readable only by its owner.
The application user must choose a new password during the first login.

Keycloak administration
URL:      https://${MONURA_AUTH_DOMAIN}/admin/
Username: ${KEYCLOAK_ADMIN_USERNAME}
Password: ${KEYCLOAK_ADMIN_PASSWORD}

Initial Monura application user
URL:      https://${MONURA_APP_DOMAIN}
Username: ${MONURA_INITIAL_USER_USERNAME}
Password: ${MONURA_INITIAL_USER_PASSWORD}
EOF
  publish_generated_file "${temporary_file}" "${CREDENTIALS_FILE}"
}

write_compose_environment() {
  local temporary_file

  temporary_file="$(mktemp "${ENV_FILE}.XXXXXX")" || \
    die "Could not create the temporary deployment environment."
  cat >"${temporary_file}" <<EOF
COMPOSE_PROJECT_NAME=${PROJECT_NAME}
MONURA_DOCKER_ROOT=${MONURA_DOCKER_ROOT:-}
MONURA_DEPLOYMENT_DIR=${RUNTIME_DIR}
MONURA_PROJECT_DIR=${PROJECT_DIR}
MONURA_APP_DOMAIN=${MONURA_APP_DOMAIN}
MONURA_AUTH_DOMAIN=${MONURA_AUTH_DOMAIN}
PROXY_MODE=${PROXY_MODE}
MONURA_BIND_ADDRESS=${MONURA_BIND_ADDRESS:-127.0.0.1}
MONURA_APP_PORT=${MONURA_APP_PORT:-18080}
MONURA_AUTH_PORT=${MONURA_AUTH_PORT:-18081}
MONURA_PROXY_NETWORK=${MONURA_PROXY_NETWORK:-unused}
KEYCLOAK_VERSION=26.6.3
MONURA_ENABLED_MODULES=${MONURA_ENABLED_MODULES}
MONURA_DB_PASSWORD=${MONURA_DB_PASSWORD}
KEYCLOAK_DB_PASSWORD=${KEYCLOAK_DB_PASSWORD}
KEYCLOAK_ADMIN_USERNAME=${KEYCLOAK_ADMIN_USERNAME}
KEYCLOAK_ADMIN_PASSWORD=${KEYCLOAK_ADMIN_PASSWORD}
MONURA_INITIAL_USER_USERNAME=${MONURA_INITIAL_USER_USERNAME}
MONURA_INITIAL_USER_EMAIL=${MONURA_INITIAL_USER_EMAIL}
MONURA_INITIAL_USER_PASSWORD=${MONURA_INITIAL_USER_PASSWORD}
EOF
  publish_generated_file "${temporary_file}" "${ENV_FILE}"
}

write_runtime_pointer() {
  local temporary_file

  temporary_file="$(mktemp "${RUNTIME_POINTER_FILE}.XXXXXX")" || \
    die "Could not create the temporary runtime pointer."
  cat >"${temporary_file}" <<EOF
MONURA_DOCKER_ROOT=${MONURA_DOCKER_ROOT:-}
MONURA_DEPLOYMENT_DIR=${RUNTIME_DIR}
EOF
  publish_generated_file "${temporary_file}" "${RUNTIME_POINTER_FILE}"
}

publish_generated_file() {
  local temporary_file="$1"
  local target_file="$2"

  chmod 600 "${temporary_file}" || {
    rm -f -- "${temporary_file}"
    die "Could not protect generated file ${target_file}."
  }
  mv -f -- "${temporary_file}" "${target_file}" || {
    rm -f -- "${temporary_file}"
    die "Could not atomically publish generated file ${target_file}."
  }
}

write_compose_file() {
  local monura_ports=""
  local keycloak_ports=""
  local monura_networks=$'    networks:\n      - backend'
  local keycloak_networks=$'    networks:\n      - backend'
  local proxy_network_definition=""
  local temporary_file

  [[ -n "${COMPOSE_FILE}" ]] || die "No compose file path configured."

  if [[ "${PROXY_MODE}" == "host" ]]; then
    monura_ports=$'    ports:\n      - "${MONURA_BIND_ADDRESS:-127.0.0.1}:${MONURA_APP_PORT:-18080}:8000"\n'
    keycloak_ports=$'    ports:\n      - "${MONURA_BIND_ADDRESS:-127.0.0.1}:${MONURA_AUTH_PORT:-18081}:8080"\n'
  else
    monura_networks+=$'\n      - proxy'
    keycloak_networks+=$'\n      - proxy'
    # Keep Compose interpolation literal in the generated file.
    # shellcheck disable=SC2016
    proxy_network_definition='  proxy:
    external: true
    name: ${MONURA_PROXY_NETWORK:?Select the proxy Docker network in installation/install.sh}'
  fi

  temporary_file="$(mktemp "${COMPOSE_FILE}.XXXXXX")" || \
    die "Could not create the temporary Compose configuration."
  cat >"${temporary_file}" <<EOF
name: ${PROJECT_NAME}

services:
  monura-db:
    image: postgres:16-alpine
    container_name: monura-production-postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: monura
      POSTGRES_USER: monura
      POSTGRES_PASSWORD: \${MONURA_DB_PASSWORD:?Run installation/install.sh first}
    volumes:
      - monura-db-data:/var/lib/postgresql/data
    networks:
      - backend
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U monura -d monura"]
      interval: 10s
      timeout: 5s
      retries: 10

  monura:
    image: monura-production-app:latest
    container_name: monura-production-app
    restart: unless-stopped
    build:
      context: \${MONURA_PROJECT_DIR:?Run installation/install.sh first}
      dockerfile: Dockerfile
    environment:
      HOSTNAME: 0.0.0.0
      PORT: 8000
      MONURA_HOST: 0.0.0.0
      MONURA_PORT: 8000
      MONURA_DB_HOST: monura-db
      MONURA_DB_PORT: 5432
      MONURA_DB_NAME: monura
      MONURA_DB_USER: monura
      MONURA_DB_PASSWORD: \${MONURA_DB_PASSWORD:?Run installation/install.sh first}
      MONURA_DB_SSLMODE: disable
      MONURA_HOUSEHOLD_DB_ROLE: \${MONURA_HOUSEHOLD_DB_ROLE-monura_household}
      MONURA_UPLOAD_ROOT: /var/lib/monura/uploads
      MONURA_VEHICLE_OCR_URL: \${MONURA_VEHICLE_OCR_URL-}
      MONURA_VEHICLE_OCR_TOKEN: \${MONURA_VEHICLE_OCR_TOKEN-}
      MONURA_VEHICLE_OCR_TIMEOUT_MS: \${MONURA_VEHICLE_OCR_TIMEOUT_MS-20000}
      MONURA_ENABLED_MODULES: \${MONURA_ENABLED_MODULES-pantry,planning,budget}
      MONURA_KEYCLOAK_URL: https://\${MONURA_AUTH_DOMAIN:?Run installation/install.sh first}
      MONURA_KEYCLOAK_INTERNAL_URL: http://keycloak:8080
      MONURA_KEYCLOAK_REALM: monura
      MONURA_KEYCLOAK_CLIENT_ID: monura-web
      MONURA_RECIPE_SEARCH_ENABLED: \${MONURA_RECIPE_SEARCH_ENABLED-false}
      MONURA_RECIPE_SEARCH_BRAVE_API_KEY: \${MONURA_RECIPE_SEARCH_BRAVE_API_KEY-}
      MONURA_RECIPE_SEARCH_MONTHLY_LIMIT: \${MONURA_RECIPE_SEARCH_MONTHLY_LIMIT-500}
      MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID: \${MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID-}
      MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET: \${MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET-}
      MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID: \${MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID-}
      MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET: \${MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET-}
      MONURA_KEYCLOAK_REDIRECT_URI: https://\${MONURA_APP_DOMAIN:?Run installation/install.sh first}/auth/callback
    depends_on:
      monura-db:
        condition: service_healthy
${monura_networks}
${monura_ports}    healthcheck:
      test:
        [
          "CMD-SHELL",
          "wget -q -O - http://127.0.0.1:8000/api/health | grep -q '\"status\":\"ok\"'"
        ]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 20s

  keycloak-db:
    image: postgres:16-alpine
    container_name: monura-production-keycloak-postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: keycloak
      POSTGRES_USER: keycloak
      POSTGRES_PASSWORD: \${KEYCLOAK_DB_PASSWORD:?Run installation/install.sh first}
    volumes:
      - keycloak-db-data:/var/lib/postgresql/data
    networks:
      - backend
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U keycloak -d keycloak"]
      interval: 10s
      timeout: 5s
      retries: 10

  keycloak:
    image: quay.io/keycloak/keycloak:\${KEYCLOAK_VERSION:-26.6.3}
    container_name: monura-production-keycloak
    restart: unless-stopped
    command:
      - start
      - --import-realm
    environment:
      KC_DB: postgres
      KC_DB_URL: jdbc:postgresql://keycloak-db:5432/keycloak
      KC_DB_USERNAME: keycloak
      KC_DB_PASSWORD: \${KEYCLOAK_DB_PASSWORD:?Run installation/install.sh first}
      KC_HOSTNAME: https://\${MONURA_AUTH_DOMAIN:?Run installation/install.sh first}
      KC_HOSTNAME_STRICT: "true"
      KC_HTTP_ENABLED: "true"
      KC_HTTP_PORT: 8080
      KC_PROXY_HEADERS: xforwarded
      KC_HEALTH_ENABLED: "true"
      KC_BOOTSTRAP_ADMIN_USERNAME: \${KEYCLOAK_ADMIN_USERNAME:?Run installation/install.sh first}
      KC_BOOTSTRAP_ADMIN_PASSWORD: \${KEYCLOAK_ADMIN_PASSWORD:?Run installation/install.sh first}
      MONURA_APP_URL: https://\${MONURA_APP_DOMAIN:?Run installation/install.sh first}
      MONURA_INITIAL_USER_USERNAME: \${MONURA_INITIAL_USER_USERNAME:?Run installation/install.sh first}
      MONURA_INITIAL_USER_EMAIL: \${MONURA_INITIAL_USER_EMAIL:?Run installation/install.sh first}
      MONURA_INITIAL_USER_PASSWORD: \${MONURA_INITIAL_USER_PASSWORD:?Run installation/install.sh first}
    depends_on:
      keycloak-db:
        condition: service_healthy
    volumes:
      - \${MONURA_PROJECT_DIR:?Run installation/install.sh first}/installation/keycloak/monura-realm.json:/opt/keycloak/data/import/monura-realm.json:ro
      - \${MONURA_PROJECT_DIR:?Run installation/install.sh first}/keycloak/themes/monura:/opt/keycloak/themes/monura:ro
${keycloak_networks}
${keycloak_ports}

networks:
  backend:
${proxy_network_definition}

volumes:
  monura-db-data:
    name: monura-production-db
  keycloak-db-data:
    name: monura-production-keycloak-db
EOF
  publish_generated_file "${temporary_file}" "${COMPOSE_FILE}"
}

select_proxy_mode() {
  local selection
  local native_status="not detected"
  local docker_candidates

  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet nginx 2>/dev/null; then
    native_status="running"
  elif pgrep -x nginx >/dev/null 2>&1; then
    native_status="running"
  fi

  docker_candidates="$(docker ps --format '{{.Names}} | {{.Image}}' | grep -Ei 'nginx|proxy' || true)"

  printf '\nProxy detection\n'
  printf '%s\n' '---------------'
  printf 'Host-installed Nginx: %s\n' "${native_status}"
  if [[ -n "${docker_candidates}" ]]; then
    printf 'Possible Docker proxy containers:\n%s\n' "${docker_candidates}"
  else
    printf 'Docker proxy containers: none automatically detected\n'
  fi

  while true; do
    printf '\n1) Nginx is installed directly on this server\n'
    printf '2) Nginx runs on another host and connects over the network\n'
    printf '3) Nginx or Nginx Proxy Manager runs in Docker on this server\n'
    read -r -p 'Select 1, 2, or 3: ' selection
    case "${selection}" in
      1)
        PROXY_MODE="host"
        MONURA_BIND_ADDRESS="127.0.0.1"
        ask_port MONURA_APP_PORT "Private localhost port for Monura" "18080"
        ask_port MONURA_AUTH_PORT "Private localhost port for Keycloak" "18081"
        [[ "${MONURA_APP_PORT}" != "${MONURA_AUTH_PORT}" ]] || die "The two private ports must be different."
        MONURA_PROXY_NETWORK="unused"
        return
        ;;
      2)
        PROXY_MODE="host"
        ask_bind_address MONURA_BIND_ADDRESS "Network bind address for Monura and Keycloak" "0.0.0.0"
        ask_port MONURA_APP_PORT "Network port for Monura" "18080"
        ask_port MONURA_AUTH_PORT "Network port for Keycloak" "18081"
        [[ "${MONURA_APP_PORT}" != "${MONURA_AUTH_PORT}" ]] || die "The two network ports must be different."
        MONURA_PROXY_NETWORK="unused"
        return
        ;;
      3)
        PROXY_MODE="docker"
        MONURA_BIND_ADDRESS="127.0.0.1"
        select_docker_proxy_network
        MONURA_APP_PORT="18080"
        MONURA_AUTH_PORT="18081"
        return
        ;;
      *)
        printf 'Enter 1, 2, or 3.\n'
        ;;
    esac
  done
}

select_docker_proxy_network() {
  local container_name
  local default_network
  local network_name
  local networks

  while true; do
    prompt_value container_name "Name of the running Nginx/proxy container"
    if docker inspect "${container_name}" >/dev/null 2>&1; then
      break
    fi
    printf 'Docker container "%s" was not found.\n' "${container_name}"
  done

  networks="$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "${container_name}")"
  [[ -n "${networks}" ]] || die "The proxy container is not attached to a Docker network."
  default_network="$(printf '%s\n' "${networks}" | head -n 1)"

  printf 'Networks attached to %s:\n%s\n' "${container_name}" "${networks}"
  while true; do
    prompt_value network_name "Docker network shared with the proxy" "${default_network}"
    if ! [[ "${network_name}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
      printf 'The network name contains unsupported characters.\n'
    elif docker network inspect "${network_name}" >/dev/null 2>&1; then
      MONURA_PROXY_NETWORK="${network_name}"
      return
    else
      printf 'Docker network "%s" was not found.\n' "${network_name}"
    fi
  done
}

deploy_stack() {
  load_runtime
  compose config --quiet
  compose build monura
  compose up -d monura-db keycloak-db keycloak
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
}

main() {
  local pending_operation

  parse_install_arguments "$@"
  require_command docker
  require_command git
  require_command openssl

  docker info >/dev/null 2>&1 || die "Docker is not available to this user. Run with a Docker-enabled account or use sudo."
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (the command must be 'docker compose')."

  printf '\nMonura production installation wizard\n'
  printf '%s\n\n' '====================================='
  printf 'The wizard creates four containers: Monura, its database, Keycloak, and its database.\n'
  printf 'It does not replace your existing Nginx proxy or manage its TLS certificates.\n\n'

  resolve_runtime_paths
  if [[ -f "${ENV_FILE}" ]]; then
    if prompt_yes_no "An installation configuration already exists. Retry/update that deployment?" "yes"; then
      (( INSTALL_MODULE_SELECTION_PROVIDED == 0 )) || \
        die "--modules is only valid for a first installation. Use installation/modules.sh for an existing deployment."
      load_runtime
      trap release_maintenance_lock EXIT
      trap 'exit 130' INT
      trap 'exit 143' TERM
      acquire_maintenance_lock install-retry
      load_runtime
      pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
      [[ -z "${pending_operation}" || "${pending_operation}" == "install" || \
        "${pending_operation}" == "install-retry" ]] || \
        die "Pending ${pending_operation} maintenance must be recovered before retrying installation."
      persist_enabled_modules "${MONURA_ENABLED_MODULES}"
      write_maintenance_journal \
        install-retry publishing-config \
        "Resolve the configuration error, then run installation/install.sh again." \
        "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}"
      if [[ -n "${COMPOSE_FILE}" ]]; then
        write_compose_file
      fi
      write_credentials
      if [[ "${PROXY_MODE}" == "host" ]]; then
        write_host_nginx_config
      fi
      update_deployment_info
      if [[ "${RUNTIME_DIR}" != "${DEFAULT_RUNTIME_DIR}" ]]; then
        write_runtime_pointer
      fi
      write_maintenance_journal \
        install-retry deploying \
        "Resolve the deployment error, then run installation/install.sh again." \
        "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}"
      deploy_stack
      clear_maintenance_journal
      release_maintenance_lock
      trap - EXIT INT TERM
      printf '\nDeployment is running. Configuration: %s\n' "${INFO_FILE}"
      exit 0
    fi
    die "Existing configuration kept unchanged."
  fi

  ask_domain MONURA_APP_DOMAIN "Public Monura domain (example: monura.example.com)"
  ask_domain MONURA_AUTH_DOMAIN "Public login domain (example: login.example.com)"
  [[ "${MONURA_APP_DOMAIN}" != "${MONURA_AUTH_DOMAIN}" ]] || die "Monura and Keycloak must use different domains."

  ask_docker_root
  set_runtime_paths "${MONURA_DEPLOYMENT_DIR}"

  select_proxy_mode

  if (( INSTALL_MODULE_SELECTION_PROVIDED == 1 )); then
    MONURA_ENABLED_MODULES="${INSTALL_MODULE_SELECTION}"
    export MONURA_ENABLED_MODULES
  else
    ask_enabled_modules
  fi

  printf '\nInitial accounts\n'
  printf '%s\n' '----------------'
  ask_username KEYCLOAK_ADMIN_USERNAME "Keycloak administrator username" "monura-admin"
  ask_username MONURA_INITIAL_USER_USERNAME "Initial Monura application username" "monura-user"
  ask_email MONURA_INITIAL_USER_EMAIL "Email address for the initial Monura user"
  [[ "${KEYCLOAK_ADMIN_USERNAME}" != "${MONURA_INITIAL_USER_USERNAME}" ]] || die "Use different administrator and application usernames."

  KEYCLOAK_ADMIN_PASSWORD="$(generate_password)"
  MONURA_INITIAL_USER_PASSWORD="$(generate_password)"
  MONURA_DB_PASSWORD="$(generate_password)"
  KEYCLOAK_DB_PASSWORD="$(generate_password)"

  printf '\nReview\n'
  printf '%s\n' '------'
  printf 'Monura URL:  https://%s\n' "${MONURA_APP_DOMAIN}"
  printf 'Login URL:   https://%s\n' "${MONURA_AUTH_DOMAIN}"
  printf 'Proxy mode:  %s\n' "${PROXY_MODE}"
  printf 'Modules:     %s\n' "${MONURA_ENABLED_MODULES}"
  printf 'Pantry planning integration: %s\n' "$(module_integration_status "${MONURA_ENABLED_MODULES}")"
  printf 'Docker dir:  %s\n' "${MONURA_DOCKER_ROOT}"
  printf 'Compose dir: %s\n' "${RUNTIME_DIR}"
  if [[ "${PROXY_MODE}" == "host" ]]; then
    printf 'Bind address: %s\n' "${MONURA_BIND_ADDRESS}"
  fi
  printf 'The databases will be stored in persistent Docker volumes.\n'

  prompt_yes_no "Create and start this production deployment?" "yes" || die "Installation cancelled; nothing was written."

  umask 077
  mkdir -p "${DEFAULT_RUNTIME_DIR}" "${RUNTIME_DIR}"

  trap release_maintenance_lock EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  acquire_maintenance_lock install
  write_maintenance_journal \
    install publishing-config \
    "Resolve the configuration error, then run installation/install.sh again." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}"
  write_compose_environment
  write_compose_file
  write_credentials
  if [[ "${PROXY_MODE}" == "host" ]]; then
    write_host_nginx_config
  fi
  update_deployment_info
  write_runtime_pointer

  write_maintenance_journal \
    install deploying \
    "Resolve the deployment error, then run installation/install.sh again." \
    "${MONURA_ENABLED_MODULES}" "${MONURA_ENABLED_MODULES}"
  deploy_stack
  clear_maintenance_journal
  release_maintenance_lock
  trap - EXIT INT TERM

  printf '\nMonura containers are running.\n\n'
  printf 'Next steps:\n'
  printf '1. Open %s\n' "${INFO_FILE}"
  printf '2. Add both proxy hosts and valid HTTPS certificates to the existing Nginx proxy.\n'
  printf '3. Save the credentials from %s in a password manager.\n' "${CREDENTIALS_FILE}"
  printf '4. Open https://%s and sign in with the initial Monura user.\n' "${MONURA_APP_DOMAIN}"
}

if [[ "${MONURA_INSTALL_SOURCE_ONLY:-0}" != "1" ]]; then
  main "$@"
fi
