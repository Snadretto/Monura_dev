#!/usr/bin/env bash

set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

require_command docker
load_runtime

failures=0

printf 'Monura deployment\n'
printf '%s\n\n' '================='
compose ps

printf '\nInternal checks\n'
printf '%s\n' '---------------'

if compose exec -T monura node -e \
  "fetch('http://127.0.0.1:8000/api/health').then(async r => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }).catch(error => { console.error(error.message); process.exit(1); })"; then
  printf 'Monura:  healthy\n'
else
  printf 'Monura:  FAILED\n'
  failures=$((failures + 1))
fi

if compose exec -T monura node -e \
  "fetch('http://keycloak:8080/realms/monura/.well-known/openid-configuration').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
  printf 'Keycloak: healthy\n'
else
  printf 'Keycloak: FAILED\n'
  failures=$((failures + 1))
fi

printf '\nPublic URLs\n'
printf '%s\n' '-----------'
printf 'Monura: https://%s\n' "${MONURA_APP_DOMAIN}"
printf 'Login:  https://%s\n' "${MONURA_AUTH_DOMAIN}"

exit "${failures}"
