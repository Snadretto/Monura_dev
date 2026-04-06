# Monura Food Storage

Monura is a lightweight pantry and food storage website for tracking what is in stock, which storage zone it lives in, and what should be used next.

## Features

- Add, edit, delete, restock, and consume storage items
- Filter by search term, category, zone, and stock status
- Track reserve thresholds and best-before dates
- Dashboard cards for expiring, expired, and low-stock items
- Persistent SQLite storage through a Docker volume

## Run With Docker

```bash
docker compose up --build
```

Open `http://localhost:8000`.

## Local Run

```bash
python backend/app.py
```

Open `http://localhost:8000`.

## Tests

```bash
python -m unittest discover -s backend/tests
```
