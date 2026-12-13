# Monura

Monura is a private household cockpit for pantry inventory, recipes, meal planning,
shopping lists, personal budgeting, and vehicle records.

The application now runs as a single `Next.js` + `TypeScript` codebase:

- Next.js App Router for the frontend and HTTP routes
- Typed Node.js backend logic behind Next route handlers
- PostgreSQL for household metadata and all five modules
- Keycloak for login, callback, logout, and session bootstrapping
- Docker Compose stack for Monura, PostgreSQL, Keycloak, and the Keycloak database

For repository work, start with [AGENTS.md](AGENTS.md) and the focused commands in
[Development and verification](docs/development.md). All five modules use household-bound
access and safe household switching; see
[implementation status](docs/feature-checkpoint.md). Explicit operator upgrades and recovery
are described in [Household operations](docs/household-operations.md).
The user accepted the locally tested recipe-planning implementation for pull-request
review on 2026-10-25. See [recipe-planning acceptance and upgrade notes](docs/planning-acceptance.md)
for scope, evidence and remaining device/production checks. Production rollout is a separate operation.
The current standalone Recipes release is described in the
[#94 review handover](docs/planning/recipes-module-review.md), with its
[operator upgrade/rollback guide](docs/planning/recipes-module-operator.md). The user
accepted the extraction on 2026-11-10 and authorized closure of #94 / Epic #86.
The reported shopping-list design concerns belong to a separate future user issue/order.

Application-wide observability starts with the [architecture and measurement contract](docs/observability/README.md)
and [coverage matrix](docs/observability/coverage.md). #98 provides an inventory and CI
drift guard for Core and all five modules; the monitoring stack and instrumentation
remain follow-up work in Epic #97. No telemetry service is enabled by this contract.
The [#99 decision draft](docs/observability/decisions.md) keeps proposed operating
budgets, pending user choices and instance-specific activation approvals separate.

## Features

- Add, edit, delete, restock, and consume pantry items
- Filter by search term, category, zone, and stock status
- Track reserve thresholds and best-before dates
- Manage storage zones with floor, room, and details
- Build shopping lists with optional flexible item metadata
- Use Recipes as an independent module for household recipes with reusable ingredients, exact quantities, serving previews and accessible editors
- Plan weekly meals with saved recipe snapshots and procurement runs spanning multiple weeks
- Explicitly link ingredients to Pantry, review stock/expiry and confirm only missing shopping quantities
- Preserve manual shopping items and recorded purchases when recalculating; no automatic stock movements
- Choose from 50 Swiss starter recipes and import editable household copies without overwriting existing recipes
- Import supported public recipe URLs into editable drafts with source attribution and explicit ingredient/quantity review
- Manage vehicle master data, a one-time starting odometer with fuel/charge-derived progress, or trip-distance history for vehicles without energy tracking
- Track leased-vehicle contract rates and distance allowances with monthly availability, end-of-term projection, document links, and accrued costs per kilometre
- Store typed and custom type-approval data, itemized service work, next-service thresholds, and protected invoice links
- Review protected invoice OCR as editable drafts and create itemized vehicle costs only after explicit confirmation
- Derive current mileage, travelled distance, selectable-period daily/monthly distance averages, energy costs, unit prices, and full-fill consumption
- Correct recorded mileage, fuel/charge, event, tire, vignette, and protected-document metadata without replacing their histories
- Summarize total fleet costs, tracked distance, weighted cost per kilometre, and due vehicle notices
- Keycloak-backed login flow with app sessions

## Workspace Design

Monura uses compact responsive navigation, task-focused Budget tabs, a unified Pantry
search, and keyboard-friendly modal editors. Light/dark surfaces and the Keycloak
sign-in screen share a quieter visual style with improved contrast.

See [Workspace design refresh](docs/workspace-design.md) for the changes, interaction
behaviour, implementation boundaries, and verification scope.

## Local Development

Use Node 24, matching `.nvmrc`, Docker and CI (`nvm use` if you use nvm).

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`.

The app expects PostgreSQL. By default it connects to:

- host: `localhost`
- port: `5432`
- database: `monura`
- user: `monura`
- password: `monura`

You can override that with:

- `MONURA_DB_HOST`
- `MONURA_DB_PORT`
- `MONURA_DB_NAME`
- `MONURA_DB_USER`
- `MONURA_DB_PASSWORD`
- `MONURA_DB_SSLMODE` (`verify-full` by default; use `disable` only for an isolated local database)
- `MONURA_DB_CONNECT_TIMEOUT`
- `MONURA_DB_DSN`

Remote PostgreSQL connections must validate the server certificate. Use `sslmode=verify-full` in a
DSN and add `sslrootcert=/path/to/ca.pem` when the certificate is signed by a private CA.

Keycloak settings can be overridden with:

- `MONURA_KEYCLOAK_URL`
- `MONURA_KEYCLOAK_INTERNAL_URL`
- `MONURA_KEYCLOAK_REALM`
- `MONURA_KEYCLOAK_CLIENT_ID`
- `MONURA_KEYCLOAK_REDIRECT_URI`

Vehicle invoices can always be reviewed from pasted OCR text. To extract uploaded PDFs/images
through a self-hosted adapter, set `MONURA_VEHICLE_OCR_URL`; optionally set
`MONURA_VEHICLE_OCR_TOKEN` and `MONURA_VEHICLE_OCR_TIMEOUT_MS` (default `20000`). The endpoint
receives multipart fields `file` and `document_type` and returns JSON `{ "text": "...", "confidence": 0.9 }`.

Optional application modules are selected at runtime with `MONURA_ENABLED_MODULES`. Use a
comma-separated, non-empty subset of `pantry`, `planning`, `budget`, `vehicles`, and `recipes`, for example
`MONURA_ENABLED_MODULES=planning,budget`. Values are normalized and deduplicated; empty or unknown
module IDs stop the server with a configuration error. When the setting is absent, the legacy
Pantry/Planning/Budget set remains enabled so an update never activates additional modules implicitly.

[Recipes is an independent runtime module](docs/planning/recipes-module-acceptance.md)
with Recipe book, Week plan, reviewed source imports and 50 explicit Swiss starter
choices. It requires global selection, household assignment and active membership.
New selected owners initialize Recipes v1 / Planning v7 independently. Existing
Planning recipe data requires the [reviewed offline handover](docs/planning/recipes-module-handover.md);
ordinary startup never transfers it or infers new access. After completed apply,
`installation/recipes-handover.sh resume` verifies and starts the owning runtime.
Keep verified pre-upgrade backups and matching previous application/configuration.

`npm run test:recipes:browser` checks actual components with synthetic APIs and the
production catalog. `npm run test:e2e` checks real Keycloak/PostgreSQL/browser flows,
then full database/upload/configuration restore and fresh OIDC login. Human acceptance
and deployment remain separate; see [the technical checkpoint](docs/planning/recipes-module-acceptance.md).

The authenticated Core shell, health/session/module APIs, migration ledger, and Keycloak identity
services are permanent parts of every deployment; they are not selectable modules or purge targets.
Recipes owns the recipe book, [reviewed URL imports](docs/planning-recipe-url-import.md),
the 50 Swiss starter choices and weekly meals. Planning's mounted workspace contains
shopping lists, including saved meal-origin history, and the direct Pantry restock guidance
when both modules are effective. Recipes + Pantry enables explicit stock identities/review;
Recipes + Planning enables procurement runs; reviewed stock-aware shopping confirmation
requires all three. The Recipes-only UI issues no Planning/Pantry requests. Existing Pantry identities remain preserved;
names such as “Ei” and “Eier” never create a stock link automatically.

[#81's confirmed stock bookings](docs/planning/stock-booking-contract.md) add explicit
purchase put-away (Planning + Pantry) and cooking consumption (Recipes + Pantry).
Both support actual quantities and split lots; Pantry owns atomic stock/receipt
writes, duplicate protection and independent correction/reversal history. Checking
a shopping item still never changes stock. Pantry v5 adds history tables without
rebuilding existing inventory. Deployment and human acceptance remain separate.

Backend table, route, migration, disable/reactivation, purge, and recovery ownership is documented in
[`docs/module-backend-boundaries.md`](docs/module-backend-boundaries.md).
Frontend shell, module entry, standalone Planning, request-isolation, and optional integration
ownership is documented in
[`docs/module-frontend-boundaries.md`](docs/module-frontend-boundaries.md).

## Docker

```bash
Copy-Item .env.example .env
docker compose up --build
```

On Linux or macOS, use `cp .env.example .env`. Fill every empty password value with a different
random password before starting the stack.

The Compose stack starts:

- `monura` as the Next.js standalone server
- `monura-db` for application data
- `keycloak-db` for Keycloak data
- `keycloak` for authentication

The Monura service is exposed on port `8000` and expects an HTTPS reverse proxy for
`monura.snadro.ddns.net`. Keycloak is exposed on port `8080` and expects an HTTPS reverse proxy for
`keycloak.snadro.ddns.net`.

## Keycloak

- Monura app: `https://monura.snadro.ddns.net`
- Login preview: `https://monura.snadro.ddns.net/login`
- Keycloak: `https://keycloak.snadro.ddns.net`
- Administrator credentials: values set in `.env`

The Docker stack imports the realm definition from `keycloak/realm/monura-realm.json` and mounts the theme from `keycloak/themes/monura/login/`.
The realm import intentionally contains no application user. Create one through the Keycloak
administration console, or use the guided production installer to generate an initial user.

## Tests

```bash
npm run check
```

This runs TypeScript and all non-PostgreSQL tests. Use `npm run test:budget`, `test:pantry`,
`test:planning`, `test:vehicles` or `test:core` for focused iteration. Additional Vitest
arguments remain supported, for example `npm test -- tests/module-ui-network.test.tsx`.

Run `npm run test:postgres` with `MONURA_TEST_DATABASE_URL` pointing to a disposable
PostgreSQL 16 database. The command requires that explicit URL, selects the real-DB suites
and supplies their serial execution and timeouts. They create/remove uniquely named test
schemas/roles and never reset `public`. `npm test` retains full-suite discovery and enables
those suites when the URL is set. See [Development and verification](docs/development.md)
for suite ownership, prerequisites and Node 26/jsdom compatibility.

## Production Build

```bash
npm run build
```

## Android App

`android-app/` contains a stateless Android client that opens the public Monura application without
using the phone's browser. It supports an in-memory public URL for another Monura instance and does
not persist the selected URL or Monura data.

See [`android-app/README.md`](android-app/README.md) for privacy behavior, network policy, and build
instructions.

## Production Installation

`installation/` contains the guided Linux/Docker production installer, proxy instructions, generated
deployment-information format, module lifecycle commands, status checks, updates, and verified
database backup/restore scripts. A first install accepts any non-empty selection of
Pantry, Planning, Budget, Vehicles and Recipes interactively or through `--modules`, for example:

```bash
bash installation/install.sh --modules planning,budget
```

Existing deployments use `installation/modules.sh` to list, enable, disable, re-enable, or explicitly
purge one disabled module. Ordinary disablement preserves all module tables and data; purge requires
an owned-data plan, a fresh verified backup, and exact target confirmation, and is irreversible
except through a full restore. Purge affects the selected module in **all households**.
Updates preserve the configured module set, and restores reinstate
the set recorded in the backup manifest.

There is no separate `remove` operation: operational removal means the reversible `disable` command.
See the installation guide for the 31 supported combinations, both Pantry/Planning transition
orders, recovery procedures, and troubleshooting for invalid configuration, migrations, disabled
URLs, updates, and restores.

Start with [`installation/README.md`](installation/README.md). Do not deploy the development
`docker-compose.yml` unchanged to a public server.

## License

Monura is licensed under the GNU Affero General Public License v3.0 or later
(`AGPL-3.0-or-later`).

Commercial use is allowed under the AGPL. Commercial products or services that include, modify,
distribute, or offer a network-accessible modified version of Monura must comply with the AGPL
source-code and copyleft requirements for the covered work.

Closed-source or proprietary commercial use outside the AGPL terms requires separate written
permission from the copyright holder.

Copyright (C) 2026 Snadretto.
