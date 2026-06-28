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

printf 'Creating a database backup before updating...\n'
bash "${INSTALLATION_DIR}/backup.sh"

printf '\nDownloading the latest Monura source...\n'
git -C "${PROJECT_DIR}" pull --ff-only

printf '\nRebuilding and restarting Monura...\n'
load_runtime
compose config --quiet
compose up -d --build
wait_for_service monura 240
wait_for_service keycloak 240
wait_for_keycloak_realm 240

printf '\nUpdate completed successfully.\n'
compose ps
