from __future__ import annotations

import os
import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

try:
    import psycopg
    from psycopg.rows import dict_row
except ModuleNotFoundError:
    psycopg = None
    dict_row = None

DB_HOST = os.environ.get("MONURA_DB_HOST", "localhost").strip()
DB_PORT = int(os.environ.get("MONURA_DB_PORT", "5432"))
DB_NAME = os.environ.get("MONURA_DB_NAME", "monura").strip()
DB_USER = os.environ.get("MONURA_DB_USER", "monura").strip()
DB_PASSWORD = os.environ.get("MONURA_DB_PASSWORD", "monura")
DB_SSLMODE = os.environ.get("MONURA_DB_SSLMODE", "verify-full").strip()
DB_CONNECT_TIMEOUT = int(os.environ.get("MONURA_DB_CONNECT_TIMEOUT", "10"))
DB_DSN = os.environ.get("MONURA_DB_DSN", "").strip()

DatabaseRow = sqlite3.Row | dict[str, Any]


class PostgresCursor:
    def __init__(self, cursor: Any, *, lastrowid: int | None = None) -> None:
        self._cursor = cursor
        self.lastrowid = lastrowid

    def fetchone(self) -> DatabaseRow | None:
        return self._cursor.fetchone()

    def fetchall(self) -> list[DatabaseRow]:
        return self._cursor.fetchall()

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount


class PostgresConnection:
    def __init__(self, connection: Any) -> None:
        self._connection = connection

    def __enter__(self) -> PostgresConnection:
        self._connection.__enter__()
        return self

    def __exit__(self, exc_type: Any, exc_value: Any, traceback: Any) -> bool | None:
        return self._connection.__exit__(exc_type, exc_value, traceback)

    def close(self) -> None:
        self._connection.close()

    def commit(self) -> None:
        self._connection.commit()

    def rollback(self) -> None:
        self._connection.rollback()

    def execute(self, query: str, parameters: Any = None) -> PostgresCursor:
        cursor = self._connection.cursor()
        cursor.execute(self._translate_query(query), parameters or ())

        lastrowid: int | None = None
        if query.lstrip().upper().startswith("INSERT INTO"):
            lastval_cursor = self._connection.cursor()
            lastval_cursor.execute("SELECT LASTVAL() AS lastval")
            lastval_row = lastval_cursor.fetchone()
            if lastval_row is not None:
                lastrowid = int(lastval_row["lastval"])
            lastval_cursor.close()

        return PostgresCursor(cursor, lastrowid=lastrowid)

    def executemany(self, query: str, parameter_sets: Any) -> PostgresCursor:
        cursor = self._connection.cursor()
        cursor.executemany(self._translate_query(query), parameter_sets)
        return PostgresCursor(cursor)

    @staticmethod
    def _translate_query(query: str) -> str:
        return query.replace("?", "%s")


DatabaseConnection = sqlite3.Connection | PostgresConnection


def get_connection() -> DatabaseConnection:
    if psycopg is None or dict_row is None:
        raise RuntimeError(
            "psycopg is required to run Monura with PostgreSQL. Install dependencies before starting the backend."
        )

    connect_kwargs: dict[str, Any] = {"row_factory": dict_row}
    if DB_DSN:
        connect_kwargs["conninfo"] = DB_DSN
    else:
        connect_kwargs.update(
            {
                "host": DB_HOST,
                "port": DB_PORT,
                "dbname": DB_NAME,
                "user": DB_USER,
                "password": DB_PASSWORD,
                "connect_timeout": DB_CONNECT_TIMEOUT,
            }
        )
        if DB_SSLMODE:
            connect_kwargs["sslmode"] = DB_SSLMODE

    return PostgresConnection(psycopg.connect(**connect_kwargs))


def ensure_database(connection_factory: Callable[[], DatabaseConnection] | None = None) -> None:
    factory = connection_factory or get_connection
    with factory() as connection:
        if isinstance(connection, sqlite3.Connection):
            _ensure_sqlite_database(connection)
        else:
            _ensure_postgres_database(connection)


def _ensure_sqlite_database(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            storage_zone TEXT NOT NULL,
            quantity REAL NOT NULL,
            unit TEXT NOT NULL,
            minimum_quantity REAL NOT NULL DEFAULT 0,
            best_before TEXT,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS zones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            floor TEXT NOT NULL DEFAULT '',
            room TEXT NOT NULL DEFAULT '',
            details TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS shopping_lists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS shopping_list_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shopping_list_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            amount TEXT NOT NULL DEFAULT '',
            unit TEXT NOT NULL DEFAULT '',
            details TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_checked INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_zones_name_nocase ON zones(name COLLATE NOCASE)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id ON shopping_list_items(shopping_list_id)")

    _backfill_zones(connection, insert_statement="""
        INSERT OR IGNORE INTO zones (name, floor, room, details, created_at, updated_at)
        VALUES (?, '', '', '', ?, ?)
        """)
    connection.commit()


def _ensure_postgres_database(connection: PostgresConnection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS items (
            id BIGSERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            storage_zone TEXT NOT NULL,
            quantity DOUBLE PRECISION NOT NULL,
            unit TEXT NOT NULL,
            minimum_quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
            best_before TEXT,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS zones (
            id BIGSERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            floor TEXT NOT NULL DEFAULT '',
            room TEXT NOT NULL DEFAULT '',
            details TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS shopping_lists (
            id BIGSERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS shopping_list_items (
            id BIGSERIAL PRIMARY KEY,
            shopping_list_id BIGINT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            amount TEXT NOT NULL DEFAULT '',
            unit TEXT NOT NULL DEFAULT '',
            details TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_checked BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_zones_name_lower_unique ON zones (LOWER(name))")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id ON shopping_list_items(shopping_list_id)")

    _backfill_zones(
        connection,
        insert_statement="""
        INSERT INTO zones (name, floor, room, details, created_at, updated_at)
        VALUES (?, '', '', '', ?, ?)
        ON CONFLICT DO NOTHING
        """,
    )
    connection.commit()


def _backfill_zones(connection: DatabaseConnection, *, insert_statement: str) -> None:
    rows = connection.execute(
        """
        SELECT DISTINCT TRIM(storage_zone) AS name
        FROM items
        WHERE TRIM(storage_zone) <> ''
        """
    ).fetchall()

    if not rows:
        return

    timestamp = _current_timestamp()
    connection.executemany(
        insert_statement,
        [(str(row["name"]), timestamp, timestamp) for row in rows],
    )


def _current_timestamp() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
