# Runtime configuration reference

Read for environment defaults, Keycloak/theme configuration and Docker/database setup.
See [development commands](../development.md), [installer operations](../../installation/README.md)
and [deployment readiness](../feature-checkpoint.md) before using the operational examples.
Paths are repository-relative. Never commit real passwords or local tester accounts.

## Auth And Keycloak

Config lives in `lib/server/config.ts` and environment variables.
`instrumentation.ts` validates the same HTTPS requirements inside Next, while
`scripts/validate-runtime-config.mjs` is the fail-fast guard used by `npm start` and the standalone
Docker entry point.

| Variable | Default |
| --- | --- |
| `MONURA_KEYCLOAK_URL` | `https://keycloak.snadro.ddns.net` |
| `MONURA_KEYCLOAK_INTERNAL_URL` | Same as external URL unless set |
| `MONURA_KEYCLOAK_REALM` | `monura` |
| `MONURA_KEYCLOAK_CLIENT_ID` | `monura-web` |
| `MONURA_KEYCLOAK_REDIRECT_URI` | `https://monura.snadro.ddns.net/auth/callback` |
| `MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID`, `MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET` | Empty; optional separate server-only read client for `/admin`. Never reuse browser credentials or commit real values. Setup: `docs/household-administration-ui.md`. |
| `MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID`, `MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET` | Empty; optional separate server-only account-creation client for `/admin`. Never add write permissions to the directory client. Setup and audit contract: `docs/user-administration.md`. |

Keycloak realm and theme:

| Area | Files | Notes |
| --- | --- | --- |
| Realm import | `keycloak/realm/monura-realm.json` | HTTPS-only realm `monura`, public client `monura-web`, PKCE S256, and no bundled users or passwords. |
| Theme | `keycloak/themes/monura/login/*` | Custom login FTL, CSS, theme toggle JS, and icons. Mounted by Docker Compose. |

The app cookie is `monura_session`, `httpOnly`, and `sameSite=lax`. It is always `Secure` in
production and is also secure whenever the configured redirect URI is HTTPS. Server startup rejects
non-HTTPS public Keycloak or callback URLs in production.
The custom Keycloak form explicitly marks the form and username/password controls as credential fields,
keeping password-manager semantics limited to the actual login UI.

## Database And Docker

Database config in `lib/server/config.ts`:

| Variable | Default |
| --- | --- |
| `MONURA_DB_HOST` | `localhost` |
| `MONURA_DB_PORT` | `5432` |
| `MONURA_DB_NAME` | `monura` |
| `MONURA_DB_USER` | `monura` |
| `MONURA_DB_PASSWORD` | `monura` |
| `MONURA_DB_SSLMODE` | `verify-full` by default, `disable` in isolated Compose networks |
| `MONURA_DB_CONNECT_TIMEOUT` | `10` |
| `MONURA_DB_DSN` | Empty; if set, overrides host/port/name/user/password |
| `MONURA_HOUSEHOLD_DB_ROLE` | Required for household data; Compose supplies `monura_household`. Explicit operator verification provisions the restricted NOLOGIN role; runtime never falls back. |
| `MONURA_VEHICLE_OCR_URL` | Empty; optional self-hosted invoice OCR endpoint |
| `MONURA_VEHICLE_OCR_TOKEN` | Empty; optional Bearer token for the OCR endpoint |
| `MONURA_VEHICLE_OCR_TIMEOUT_MS` | `20000` |
| `MONURA_RECIPE_SEARCH_ENABLED` | `false`; explicit activation of Betty Bossi search via the official Brave API after terms/account review |
| `MONURA_RECIPE_SEARCH_BRAVE_API_KEY` | Empty; confidential server-only Search API key |
| `MONURA_RECIPE_SEARCH_MONTHLY_LIMIT` | `500` attempts per app process/UTC month; resets on restart, so provider-side limits are needed for a spending ceiling |

See [recipe search access, pricing, privacy and activation](../planning/recipe-source-search.md).
Search uses Brave's index and shows only Betty Bossi recipe links inside Monura.
No account/billing is created automatically; unavailable configuration affects only search.

Remote database TLS accepts only `verify-full`; certificate validation is never bypassed. A DSN may
use `sslrootcert` for a private CA. `disable` must be explicit and is reserved for local or isolated
container networks.

`docker-compose.yml` starts:

| Service | Purpose |
| --- | --- |
| `monura` | Next standalone server on container port `8000`. |
| `monura-db` | PostgreSQL 16 app database. |
| `keycloak` | Keycloak 25.0.6, realm import, mounted Monura theme. |
| `keycloak-db` | PostgreSQL 16 Keycloak database. |

The root `docker-compose.yml` is the development/local configuration and must not be exposed as-is
on a public server. It requires non-empty database and Keycloak administrator credentials from a
gitignored `.env`, uses HTTPS public endpoints, and imports no demo application user. Production
deployment is created by `installation/install.sh` as a standalone Compose project. By default the
installer asks for `/srv/docker` as the Docker base directory and writes the deployment to
`/srv/docker/compose/monura`:

- `compose.yml` is generated there as the complete production stack.
- `.env` stores runtime configuration and generated secrets, mode `0600`.
- `deployment-info.txt` stores URLs, domains, proxy targets, paths, and commands without usernames
  or passwords.
- `initial-credentials.txt` stores the generated initial credentials, mode `0600`.
- `installation/.runtime/deployment.env` is only a pointer back to the active compose directory so
  status, module lifecycle, update, backup, and restore scripts can find the deployment.

First installation accepts an interactive module selection or `--modules <csv>`. The authoritative
`MONURA_ENABLED_MODULES` value is a canonical non-empty subset of
`pantry,planning,budget,vehicles,recipes` stored in the private deployment `.env`.
Fresh interactive installations default to the four established modules; missing legacy
configuration means the pre-Vehicles three-module set. Recipes requires explicit
selection and is runtime-ready. Effective access additionally requires household
assignment, active membership and the verified owning schema. Fresh selections use
Recipes v1 / Planning v7; existing Planning v6 data never transfers through ordinary
startup. Its explicit handover and the separate verified `recipes-handover.sh resume`
are described in the [operator guide](../planning/recipes-module-operator.md).
Prepared/incomplete ownership remains blocked; completed handover admits the owning
runtime without clearing its immutable database journal.
`installation/modules.sh`
lists, enables, disables, re-enables, and explicitly purges one disabled module. Enable/disable
atomically persist the selection and recreate only the `monura` service; disable preserves schema,
ledger entries, and rows. The Pantry/Planning extension is recomputed from the effective set and is
present only when both owners are enabled. Core and Keycloak are never lifecycle targets.

Purge requires a disabled target, prints the allowlisted owned-table/existence/row-count/migration
plan with **all-households** scope, keeps Monura stopped and temporarily pauses Keycloak for a
consistent full backup, replans, and requires either exact
`PURGE <module>` input or the exact automation flag
`--confirm-purge-module-data=<same-module>`. The hashed backend plan prevents stale execution and
drops no Core/Keycloak data. Maintenance scripts share an atomic-directory PID/token lock and an
atomic stage journal; `status.sh` reports the journal and configured/running module mismatch.

Current-format backups are atomically published only after custom-archive checks and strict SHA-256
verification; they contain a manifest with the canonical module selection and a `COMPLETE` marker.
Restore validates checksums and both archives plus current-format metadata before stopping app
services, then persists the backed-up selection and reprovisions/verifies restricted role grants
before startup. Legacy backups default to Pantry/Planning/Budget. Update holds the same lock,
creates a verified backup, and preserves the configured
selection across `git pull` and rebuild. See `installation/README.md` for exit codes, interruption
recovery, rollback, and the required Planning-only through all-modules acceptance sequence.

The installer supports three proxy layouts: Nginx installed directly on the Docker host, Nginx on
another host connecting to published Docker-host ports, or Nginx/Nginx Proxy Manager running in
Docker on this host. Host/external Nginx mode uses `MONURA_BIND_ADDRESS` plus the selected Monura
and Keycloak ports; Docker proxy mode publishes no host ports and joins Monura and Keycloak to the
existing proxy network. Backups are stored under the active compose directory's `backups/` folder.

The Dockerfile copies the active Next source plus startup instrumentation into the build and adds
the runtime-validation scripts to the standalone image. It does not include legacy `backend/` or
`frontend/`.
