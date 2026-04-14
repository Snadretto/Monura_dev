# Monura

Monura is a lightweight food storage website for tracking what is in stock, which storage zone it lives in, and what should be used next.

## Features

- Add, edit, delete, restock, and consume storage items
- Filter by search term, category, zone, and stock status
- Track reserve thresholds and best-before dates
- Dashboard cards for expiring, expired, and low-stock items
- Persistent SQLite storage through a Docker volume
- Local Keycloak stack with an imported `monura` realm and a mounted Monura login theme
- Website login preview at `/login` with a required Keycloak-backed session before the app shell or pantry API can be used

## Run With Docker

```bash
docker compose up --build
```

Open `http://localhost:8000`.

## Keycloak

- Monura app: `http://localhost:8000`
- Login preview: `http://localhost:8000/login`
- Keycloak: `http://localhost:8080`
- Local admin credentials: `admin` / `admin`
- Local demo user: `chef` / `monura-demo`

The Docker stack imports the realm definition from `keycloak/realm/monura-realm.json` and mounts the theme from `keycloak/themes/monura/login/`.

## Local Run

```bash
python backend/app.py
```

Open `http://localhost:8000`.

## Tests

```bash
python -m unittest discover -s backend/tests
```
