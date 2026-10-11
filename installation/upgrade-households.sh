#!/usr/bin/env bash
set -Eeuo pipefail

INSTALLATION_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=installation/lib.sh
source "${INSTALLATION_DIR}/lib.sh"

action="${1:-}"
configuration="${2:-}"
plan_hash="${3:-}"
[[ $# -ge 2 && $# -le 3 && ( "${action}" == plan || "${action}" == apply ) ]] || \
  die "Usage: upgrade-households.sh plan <private.json> | apply <private.json> <reviewed-plan-sha256>"
[[ -f "${configuration}" && ! -L "${configuration}" ]] || die "Supply a regular private JSON configuration."
[[ "$(stat -c '%a' -- "${configuration}")" == 600 ]] || die "Protect the configuration with chmod 600."
if [[ "${action}" == plan ]]; then
  [[ $# -eq 2 ]] || die "Plan takes no confirmation hash."
else
  [[ "${plan_hash}" =~ ^[a-f0-9]{64}$ ]] || die "Apply requires the exact reviewed plan hash."
fi
require_command docker
require_command sha256sum
load_runtime
trap release_maintenance_lock EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
acquire_maintenance_lock household-upgrade
load_runtime
pending_operation="$(maintenance_journal_value OPERATION 2>/dev/null || true)"
[[ -z "${pending_operation}" || "${pending_operation}" == update || "${pending_operation}" == household-upgrade ]] || \
  die "Recover pending ${pending_operation} maintenance first."
if [[ "${pending_operation}" == update ]]; then
  previous_modules="$(maintenance_journal_value PREVIOUS_MODULES 2>/dev/null || true)"
  [[ "${previous_modules}" == "${MONURA_ENABLED_MODULES}" ]] || \
    die "Restore the interrupted update's original global module selection before confirming the household."
fi
running_id="$(compose ps --status running -q monura)" || die "Could not verify the application maintenance state."
[[ -z "${running_id}" ]] || die "Stop Monura for the household upgrade maintenance window before planning or applying."

if [[ "${action}" == apply ]]; then
  # Preserve an interrupted update's journal; the update must still finish its own checks.
  if [[ "${pending_operation}" != update ]]; then
    write_maintenance_journal household-upgrade backing-up \
      "Keep Monura stopped. Review a fresh plan with the original configuration and rerun apply."
  fi
  MONURA_BACKUP_REASON=household-upgrade bash "${INSTALLATION_DIR}/backup.sh"
  if [[ "${pending_operation}" != update ]]; then
    write_maintenance_journal household-upgrade applying \
      "Keep Monura stopped. Review a fresh plan with the original configuration and rerun apply."
  fi
fi
upgrade_command=(node scripts/household-upgrade.mjs "${action}")
if [[ "${action}" == apply ]]; then upgrade_command+=("${plan_hash}"); fi
compose run --rm --no-deps -T monura "${upgrade_command[@]}" <"${configuration}"
if [[ "${action}" == apply ]]; then
  verify_configured_module_databases
  if [[ "${pending_operation}" != update ]]; then clear_maintenance_journal; fi
  printf '\nHousehold ownership and enabled schemas verified. Monura remains stopped.\n'
  printf 'Complete installation/update verification before starting production.\n'
fi
