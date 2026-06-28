#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

require_command docker
load_runtime

BACKUP_ROOT="${INSTALLATION_DIR}/backups"
BACKUP_TIME="$(date -u +'%Y-%m-%dT%H-%M-%SZ')"
BACKUP_DIR="${BACKUP_ROOT}/${BACKUP_TIME}"

umask 077
mkdir -p "${BACKUP_DIR}"

printf 'Backing up the Monura database...\n'
compose exec -T monura-db pg_dump \
  --username=monura \
  --dbname=monura \
  --format=custom \
  --no-owner \
  --no-privileges >"${BACKUP_DIR}/monura.dump"

printf 'Backing up the Keycloak database...\n'
compose exec -T keycloak-db pg_dump \
  --username=keycloak \
  --dbname=keycloak \
  --format=custom \
  --no-owner \
  --no-privileges >"${BACKUP_DIR}/keycloak.dump"

cp "${INFO_FILE}" "${BACKUP_DIR}/deployment-info.txt"

if command -v sha256sum >/dev/null 2>&1; then
  (
    cd "${BACKUP_DIR}"
    sha256sum monura.dump keycloak.dump >SHA256SUMS
  )
fi

chmod -R go-rwx "${BACKUP_DIR}"

printf '\nBackup completed:\n%s\n' "${BACKUP_DIR}"
printf 'This directory contains private household and authentication data. Store it securely.\n'
