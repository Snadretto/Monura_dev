# Monura

Monura is a lightweight food storage website for tracking what is in stock, which storage zone it lives in, and what should be used next.

## Features

- Add, edit, delete, restock, and consume storage items
- Filter by search term, category, zone, and stock status
- Track reserve thresholds and best-before dates
- Dashboard cards for expiring, expired, and low-stock items
- Persistent PostgreSQL storage through a dedicated Docker container
- Local Keycloak stack with an imported `monura` realm and a mounted Monura login theme
- Website login preview at `/login` with a required Keycloak-backed session before the app shell or pantry API can be used

## Run With Docker

```bash
docker compose up --build
```

Open `http://monura.snadro.ddns.net`.

This starts three data services:

- `monura-db` for the Monura application data
- `keycloak-db` for Keycloak
- `keycloak` for authentication

## Keycloak

- Monura app: `http://monura.snadro.ddns.net`
- Login preview: `http://monura.snadro.ddns.net/login`
- Keycloak: `http://keycloak.snadro.ddns.net`
- Local admin credentials: `admin` / `admin`
- Local demo user: `chef` / `monura-demo`

The Docker stack imports the realm definition from `keycloak/realm/monura-realm.json` and mounts the theme from `keycloak/themes/monura/login/`.

## Local Run

```bash
python -m backend.app
```

The backend now expects PostgreSQL. By default it connects to:

- host: `localhost`
- port: `5432`
- database: `monura`
- user: `monura`
- password: `monura`

You can override that with `MONURA_DB_HOST`, `MONURA_DB_PORT`, `MONURA_DB_NAME`, `MONURA_DB_USER`, `MONURA_DB_PASSWORD`, `MONURA_DB_SSLMODE`, or `MONURA_DB_DSN`.

Open `http://monura.snadro.ddns.net`.

## Tests

```bash
python -m unittest discover -s backend/tests
```
