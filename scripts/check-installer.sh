#!/usr/bin/env bash
set -euo pipefail

for script in installation/*.sh; do
  bash -n "$script"
done
if ! command -v shellcheck >/dev/null; then
  printf 'ShellCheck is required for check:installer. See docs/development.md.\n' >&2
  exit 127
fi
shellcheck installation/*.sh
