# Development and verification

Use Node 24 (`nvm use`, `.nvmrc`), matching Docker and CI, and install with `npm ci`.
TypeScript excludes the ignored runtime `data/` directory, which may contain local operator notes or probes.
`npm run dev` starts Next on port 3000. PostgreSQL/Keycloak settings and Docker setup
are in [README](../README.md); deployment readiness is in [the checkpoint](feature-checkpoint.md).

## Commands

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | TypeScript without emitting files or changing the incremental cache |
| `npm run test:unit` | All non-PostgreSQL Vitest tests, including jsdom, security, installer and boundary tests |
| `npm run check` | Observability inventory/matrix gate, TypeScript and the full non-PostgreSQL suite |
| `npm run check:observability` | Static endpoint/method/alias, page, operational-entry, owner, evidence and measurement-contract drift checks; no backend imports or network calls |
| `npm run observability:matrix` | Validate the explicitly reviewed coverage manifest, then regenerate its Markdown matrix; never auto-add unknown endpoints |
| `npm run test:postgres` | Only real PostgreSQL suites; an explicit disposable DB URL is required |
| `npm run test:e2e` | Isolated Keycloak/PostgreSQL, Chromium desktop/mobile and all domain HTTP access boundaries; requires Docker and Playwright browser |
| `npm run test:recipes:browser` | Real desktop/light and mobile/dark component browser including stock/run/shopping integrations, with synthetic APIs and test-only readiness; no database, Keycloak or production gate override |
| `npm run test:budget` | Budget service, filters, language and request-lifecycle tests |
| `npm run test:pantry` | Pantry/UI/units/extension tests; household service rules run on PostgreSQL separately |
| `npm run test:planning` | Planning UI and Pantry extension; household service rules run on PostgreSQL separately |
| `npm run test:vehicles` | Vehicle UI/request-lifetime tests; household service rules run on PostgreSQL separately |
| `npm run test:recipes` | Recipes book/import/starter/week UI, explicit availability, API alias/loader boundaries and operator review; owning CRUD/import/meal/cancellation/RLS/handover/restore run on PostgreSQL separately |
| `npm run test:core` | Core/household/OIDC/session/directory/operator/API-client tests |
| `npm run check:installer` | Syntax-check every installation shell script, then ShellCheck (requires Bash and ShellCheck) |
| `npm run build` | Next production build and bundled maintenance/operator CLIs |
| `npm audit --omit=dev --audit-level=low` | Registry findings in production dependencies; CI gate |
| `npm audit --audit-level=low` | Registry findings in all dependencies, including test/build tools; CI gate |

Extra arguments are forwarded, for example `npm run test:budget -- -t "annual"` or
`npm test -- tests/module-ui-network.test.tsx`. Owner commands are iteration shortcuts;
run the shared boundary/network tests for changes to module loading or authorization.

The current recipe-planning scope, expected migration/stock behavior and separate user
approval are documented in [the #78 handover](planning-acceptance.md).

For any new/changed endpoint, exported method/alias, page, action, integration or
operator entry, review [the observability extension procedure](observability/README.md#extension-and-review-procedure).
Edit the explicit manifest before regenerating the matrix. The gate runs through
`npm run check` in CI; profiles are planned measurement definitions, not proof of
live instrumentation. UI-only/service changes require semantic review of surface rows.

Browser acceptance is separate from Vitest discovery. See
[integrated household acceptance](household-acceptance.md) for setup, synthetic fixture
isolation, private artifacts, coverage limits and remaining human acceptance. Never
point this runner at application data or reuse real login accounts. Default full acceptance runs
Desktop/light and Mobile/dark in separate fresh Next app processes with a 4096 MiB
heap, against the same real DB/realm. All cases and zero retries remain; memory
restart/exit messages fail the run. Per-project reports/logs are retained and merged
into `results.json`. The full run then restores both databases, protected files and
private configuration and verifies fresh login without reseeding. Focused arguments
are forwarded and do not claim the complete restore step. The disposable PostgreSQL
probe uses TCP inside its container: the official image's temporary initialization
server accepts Unix sockets before stopping again, so a socket-only readiness check
can start `createdb` too early. TCP readiness waits for the final server. Browser
cases still run with zero retries.

The recorded human acceptance and reusable walkthrough are in the
[#94 review](planning/recipes-module-review.md).

The dependency remediation and verification boundaries for #65 are documented in
[dependency security](dependency-security.md). CI requires both npm audits to succeed;
green behavior tests do not waive registry findings.

`npm test` retains full-suite discovery. Without a DB URL, real PostgreSQL suites skip;
with one, all files run serially with 30-second test/hook timeouts. `test:unit` excludes
PostgreSQL files even when the environment contains a DB URL. PostgreSQL file selection
uses the `tests/postgres-` prefix. Add new owner tests using the existing owner prefixes.

`scripts/run-tests.mjs` owns suite selection and forwards Vitest flags/exit status.
On Node 26+, when supported, it passes `--no-experimental-webstorage` to Vitest and its
workers to avoid the native WebStorage/jsdom conflict; other NODE_OPTIONS are preserved.

The installer check needs Bash and ShellCheck on PATH. On Debian/Ubuntu, ShellCheck is
provided by the `shellcheck` package. Syntax checks still run before reporting a missing
ShellCheck executable; CI's Ubuntu image supplies it.

## Real PostgreSQL

Vitest collects only `tests/**/*.test.{ts,tsx}` from the active root application.
Archived Docker release trees below `data/` must not be collected as additional
suites; browser specifications remain in their dedicated Playwright runners.

Use a dedicated disposable PostgreSQL 16 database, with privileges to create the temporary
schemas and restricted test roles used by the suites. Supply its URL through your local
environment as `MONURA_TEST_DATABASE_URL`, then run `npm run test:postgres`.
No test database credential is stored in repository configuration.

For the real archive round-trip in `postgres-household-upgrade`, also set
`MONURA_TEST_POSTGRES_TOOLS_CONTAINER` to that disposable PostgreSQL service's Docker container
ID/name. The test uses its PostgreSQL 16 `pg_dump`/`pg_restore` tools against only the generated
fixture schema and a temporary tar document archive. CI supplies its service container ID.
Without this optional setting, that archive case skips explicitly; the other PostgreSQL
upgrade/isolation tests still execute. Docker and host `tar` must be available for this case.

The suites create/drop their own random schemas/roles and do not reset `public`. The
database still must be disposable: tests exercise privileged migration and role operations.
Use a separate temporary `MONURA_UPLOAD_ROOT` for any protected-file integration fixtures.
Different schemas share database-wide advisory locks, so the runner serializes files;
individual concurrency tests still exercise simultaneous transactions intentionally.

CI provisions PostgreSQL 16 and uses the same `check`, `test:postgres`, `check:installer`
and `build` commands. Pantry/Planning service rules and household isolation require the `postgres-pantry-planning-*`
suites; the former mixed service suite now contains only authentication helpers.
Budget financial regression cases moved from `budget-service` to `postgres-budget-rules`;
`postgres-budget-tenancy` and `postgres-budget-migrations` verify household SQL properties.
Vehicles business rules moved to `postgres-vehicles-service`, `postgres-vehicles-documents-service`,
`postgres-vehicles-leasing-service`, `postgres-vehicles-mileage-baseline` and `postgres-vehicles-periodic-rules`;
`postgres-vehicles-tenancy`/`postgres-vehicles-migrations` add household/file/OCR checks.
The focused owner suites cover retained client rules and UI lifetimes.
The fast suite must not substitute for real DB tests when changing
SQL, migrations, audit rollback, locks, catalogs, role grants or RLS.

## Task-to-test routing

| Change | Additional shared checks |
| --- | --- |
| Module catalog/configuration | `module-config`, `modules-route`, `module-shell` |
| Module requests/navigation/integrations | `module-ui-network`, `module-structure`, `pantry-planning-extension` |
| Authentication/route ownership | `module-route-enforcement`, `module-route-guards`, `module-backend-boundaries`, `security-regressions` |
| Schema/migrations/purge | `module-migrations`, `module-migration-checksums`, real PostgreSQL suites |
| Shared editors/styles | `workspace-design`, `autofill-markup`, owning UI suites |
| Installer/lifecycle | `installer-module-lifecycle`, `installer-operations`, `module-maintenance-cli`, ShellCheck and production Compose validation |

Use `npm test -- <test-name>` to select these files. `pg-mem` verifies ordinary service
behavior but cannot establish transaction rollback, advisory locking or complete RLS/catalog
behavior. Legacy Python tests and Android builds are separate; see their local guidance.
