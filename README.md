# Monura

Monura is a food storage tracker for pantry inventory, storage zones, expiry pressure, reserve levels, and shopping lists.

The application now runs as a single `Next.js` + `TypeScript` codebase:

- Next.js App Router for the frontend and HTTP routes
- Typed Node.js backend logic behind Next route handlers
- PostgreSQL for pantry and planning data
- Keycloak for login, callback, logout, and session bootstrapping
- Docker Compose stack for Monura, PostgreSQL, Keycloak, and the Keycloak database

## Features

- Add, edit, delete, restock, and consume pantry items
- Filter by search term, category, zone, and stock status
- Track reserve thresholds and best-before dates
- Manage storage zones with floor, room, and details
- Build shopping lists with optional flexible item metadata
- Keycloak-backed login flow with app sessions

## Local Development

```bash
npm install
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
- `MONURA_DB_SSLMODE`
- `MONURA_DB_CONNECT_TIMEOUT`
- `MONURA_DB_DSN`

Keycloak settings can be overridden with:

- `MONURA_KEYCLOAK_URL`
- `MONURA_KEYCLOAK_INTERNAL_URL`
- `MONURA_KEYCLOAK_REALM`
- `MONURA_KEYCLOAK_CLIENT_ID`
- `MONURA_KEYCLOAK_REDIRECT_URI`

## Docker

```bash
docker compose up --build
```

The Compose stack starts:

- `monura` as the Next.js standalone server
- `monura-db` for application data
- `keycloak-db` for Keycloak data
- `keycloak` for authentication

The Monura service is exposed on `http://monura.snadro.ddns.net` through port `8000`.

## Keycloak

- Monura app: `http://monura.snadro.ddns.net`
- Login preview: `http://monura.snadro.ddns.net/login`
- Keycloak: `http://keycloak.snadro.ddns.net`
- Local admin credentials: `admin` / `admin`
- Local demo user: `chef` / `monura-demo`

The Docker stack imports the realm definition from `keycloak/realm/monura-realm.json` and mounts the theme from `keycloak/themes/monura/login/`.

## Tests

```bash
npm test
```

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
deployment-information format, status checks, updates, and database backup/restore scripts.

Start with [`installation/README.md`](installation/README.md). Do not deploy the development
`docker-compose.yml` unchanged to a public server.
