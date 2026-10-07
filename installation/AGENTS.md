# Installer and lifecycle operations

- Read `installation/README.md` for operation contracts, recovery stages and exit codes.
  Local verification uses synthetic Docker/Git fixtures, not the user's running stack.
- Install/update/module mutation/backup/restore share the maintenance lock and private
  stage journal. Preserve interruption recovery and previous selection/running state.
- Disable preserves schema/data. Purge requires a disabled exact owner, fresh verified
  backup, current plan hash and target-bound confirmation; Core is never a purge target.
- Backup/restore includes disabled module data, Keycloak and protected uploads; preserve
  checksums, COMPLETE publication and backed-up module selection.
- Runtime module configuration comes from `scripts/module-config.mjs`; absent settings
  retain the legacy Pantry/Planning/Budget set and do not silently enable Vehicles.
- Run `npm run check:installer` (Bash/ShellCheck), installer lifecycle/operations tests,
  maintenance CLI tests and relevant production Compose validation. Do not deploy the
  household feature checkpoint during a repository-only task.
