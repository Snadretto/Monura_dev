from __future__ import annotations

import base64
import json
import mimetypes
import os
import secrets
import hashlib
import sqlite3
import threading
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime
from http.cookies import SimpleCookie
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urlencode, urlparse
from urllib.request import Request, urlopen

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"
DEFAULT_DB_PATH = ROOT_DIR / "data" / "food_storage.db"
DB_PATH = Path(os.environ.get("MONURA_DB_PATH", str(DEFAULT_DB_PATH)))
HOST = os.environ.get("MONURA_HOST", "0.0.0.0")
PORT = int(os.environ.get("MONURA_PORT", "8000"))
KEYCLOAK_URL = os.environ.get("MONURA_KEYCLOAK_URL", "http://localhost:8080").rstrip("/")
KEYCLOAK_INTERNAL_URL = os.environ.get("MONURA_KEYCLOAK_INTERNAL_URL", KEYCLOAK_URL).rstrip("/")
KEYCLOAK_REALM = os.environ.get("MONURA_KEYCLOAK_REALM", "monura").strip()
KEYCLOAK_CLIENT_ID = os.environ.get("MONURA_KEYCLOAK_CLIENT_ID", "monura-web").strip()
KEYCLOAK_REDIRECT_URI = os.environ.get("MONURA_KEYCLOAK_REDIRECT_URI", "http://localhost:8000/auth/callback").strip()
EXPIRY_WARNING_DAYS = 7
MAX_NOTE_LENGTH = 400
MAX_ZONE_NAME_LENGTH = 60
MAX_ZONE_FLOOR_LENGTH = 40
MAX_ZONE_ROOM_LENGTH = 60
MAX_ZONE_DETAILS_LENGTH = 160
MAX_SHOPPING_LIST_NAME_LENGTH = 80
MAX_SHOPPING_LIST_NOTE_LENGTH = 240
MAX_SHOPPING_ENTRY_AMOUNT_LENGTH = 40
MAX_SHOPPING_ENTRY_UNIT_LENGTH = 30
MAX_SHOPPING_ENTRY_DETAILS_LENGTH = 120
SESSION_COOKIE_NAME = "monura_session"
AUTH_STATE_TTL_SECONDS = 600
SESSION_REFRESH_SKEW_SECONDS = 30
PUBLIC_FRONTEND_PATHS = {
    "/login",
    "/login/",
    "/login.css",
    "/login.js",
    "/styles.css",
}
ALLOWED_CATEGORIES = {
    "Produce",
    "Dairy",
    "Protein",
    "Pantry",
    "Frozen",
    "Prepared",
    "Beverage",
    "Snacks",
    "General",
}
AUTH_LOCK = threading.Lock()
PENDING_AUTHS: dict[str, dict[str, Any]] = {}
ACTIVE_SESSIONS: dict[str, dict[str, Any]] = {}


@dataclass
class ValidationError(Exception):
    message: str


@dataclass
class AuthenticationError(Exception):
    message: str


def current_timestamp() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def current_unix_timestamp() -> int:
    return int(time.time())


def build_realm_url(*, internal: bool = False) -> str:
    base_url = KEYCLOAK_INTERNAL_URL if internal else KEYCLOAK_URL
    return f"{base_url}/realms/{KEYCLOAK_REALM}"


def build_app_url(path: str = "/") -> str:
    parsed_redirect = urlparse(KEYCLOAK_REDIRECT_URI)
    base_url = f"{parsed_redirect.scheme}://{parsed_redirect.netloc}"
    if not path.startswith("/"):
        path = f"/{path}"
    return f"{base_url}{path}"


def sanitize_next_path(value: str | None) -> str:
    next_path = (value or "/").strip()
    if not next_path.startswith("/") or next_path.startswith("//"):
        return "/"
    if next_path.startswith("/auth/"):
        return "/"
    return next_path


def build_code_verifier() -> str:
    return secrets.token_urlsafe(72)


def build_code_challenge(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def build_authorization_url(state: str, code_challenge: str) -> str:
    query = urlencode(
        {
            "client_id": KEYCLOAK_CLIENT_ID,
            "redirect_uri": KEYCLOAK_REDIRECT_URI,
            "response_type": "code",
            "scope": "openid profile email",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
    )
    return f"{build_realm_url()}/protocol/openid-connect/auth?{query}"


def build_logout_url(id_token_hint: str | None = None) -> str:
    query_payload = {
        "client_id": KEYCLOAK_CLIENT_ID,
        "post_logout_redirect_uri": build_app_url("/login"),
    }
    if id_token_hint:
        query_payload["id_token_hint"] = id_token_hint
    return f"{build_realm_url()}/protocol/openid-connect/logout?{urlencode(query_payload)}"


def read_json_response(raw_data: bytes) -> dict[str, Any]:
    try:
        payload = json.loads(raw_data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise AuthenticationError("Authentication provider returned an invalid response.") from error

    if not isinstance(payload, dict):
        raise AuthenticationError("Authentication provider returned an unexpected payload.")
    return payload


def read_error_detail(raw_data: bytes) -> str:
    try:
        payload = json.loads(raw_data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return "Authentication provider request failed."

    if isinstance(payload, dict):
        detail = payload.get("error_description") or payload.get("error")
        if isinstance(detail, str) and detail.strip():
            return detail.strip()

    return "Authentication provider request failed."


def post_form_json(url: str, payload: dict[str, str]) -> dict[str, Any]:
    body = urlencode(payload).encode("utf-8")
    request = Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
        },
    )

    try:
        with urlopen(request, timeout=10) as response:
            return read_json_response(response.read())
    except HTTPError as error:
        raise AuthenticationError(read_error_detail(error.read())) from error
    except URLError as error:
        raise AuthenticationError("Could not reach the authentication provider.") from error


def exchange_authorization_code(code: str, code_verifier: str) -> dict[str, Any]:
    return post_form_json(
        f"{build_realm_url(internal=True)}/protocol/openid-connect/token",
        {
            "grant_type": "authorization_code",
            "client_id": KEYCLOAK_CLIENT_ID,
            "code": code,
            "redirect_uri": KEYCLOAK_REDIRECT_URI,
            "code_verifier": code_verifier,
        },
    )


def refresh_tokens(refresh_token: str) -> dict[str, Any]:
    return post_form_json(
        f"{build_realm_url(internal=True)}/protocol/openid-connect/token",
        {
            "grant_type": "refresh_token",
            "client_id": KEYCLOAK_CLIENT_ID,
            "refresh_token": refresh_token,
        },
    )


def decode_jwt_claims(token: str) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) < 2:
        raise AuthenticationError("Authentication token payload is invalid.")

    payload_segment = parts[1]
    padded_payload = payload_segment + "=" * (-len(payload_segment) % 4)

    try:
        decoded_payload = base64.urlsafe_b64decode(padded_payload.encode("ascii"))
        payload = json.loads(decoded_payload.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise AuthenticationError("Authentication token payload is invalid.") from error

    if not isinstance(payload, dict):
        raise AuthenticationError("Authentication token payload is invalid.")

    return payload


def build_user_profile(token_payload: dict[str, Any]) -> dict[str, str]:
    token_value = str(token_payload.get("id_token") or token_payload.get("access_token") or "").strip()
    if not token_value:
        raise AuthenticationError("Authentication token payload is missing.")

    payload = decode_jwt_claims(token_value)
    preferred_username = str(payload.get("preferred_username") or payload.get("email") or payload.get("sub") or "user").strip()
    full_name = str(payload.get("name") or "").strip()
    if not full_name:
        full_name = " ".join(
            part
            for part in (
                str(payload.get("given_name") or "").strip(),
                str(payload.get("family_name") or "").strip(),
            )
            if part
        )
    display_name = full_name or preferred_username
    return {
        "username": preferred_username,
        "displayName": display_name,
        "email": str(payload.get("email") or "").strip(),
    }


def cleanup_auth_state() -> None:
    now = current_unix_timestamp()

    with AUTH_LOCK:
        stale_states = [state for state, details in PENDING_AUTHS.items() if int(details.get("createdAt", 0)) + AUTH_STATE_TTL_SECONDS < now]
        for state in stale_states:
            PENDING_AUTHS.pop(state, None)

        expired_sessions = [
            session_id
            for session_id, session in ACTIVE_SESSIONS.items()
            if int(session.get("refreshExpiresAt", 0)) <= now
        ]
        for session_id in expired_sessions:
            ACTIVE_SESSIONS.pop(session_id, None)


def store_pending_auth(state: str, code_verifier: str, next_path: str) -> None:
    cleanup_auth_state()
    with AUTH_LOCK:
        PENDING_AUTHS[state] = {
            "codeVerifier": code_verifier,
            "nextPath": sanitize_next_path(next_path),
            "createdAt": current_unix_timestamp(),
        }


def pop_pending_auth(state: str) -> dict[str, Any] | None:
    cleanup_auth_state()
    with AUTH_LOCK:
        return PENDING_AUTHS.pop(state, None)


def create_session(token_payload: dict[str, Any], user: dict[str, str]) -> str:
    refresh_expires_in = max(int(token_payload.get("refresh_expires_in", 0) or 0), 1)
    session_id = secrets.token_urlsafe(32)
    now = current_unix_timestamp()

    session = {
        "user": user,
        "accessToken": str(token_payload.get("access_token") or ""),
        "refreshToken": str(token_payload.get("refresh_token") or ""),
        "idToken": str(token_payload.get("id_token") or ""),
        "accessExpiresAt": now + max(int(token_payload.get("expires_in", 0) or 0), 1),
        "refreshExpiresAt": now + refresh_expires_in,
    }

    with AUTH_LOCK:
        ACTIVE_SESSIONS[session_id] = session

    return session_id


def update_session(session_id: str, token_payload: dict[str, Any], existing_session: dict[str, Any]) -> dict[str, Any]:
    refreshed_session = {
        **existing_session,
        "accessToken": str(token_payload.get("access_token") or existing_session.get("accessToken") or ""),
        "refreshToken": str(token_payload.get("refresh_token") or existing_session.get("refreshToken") or ""),
        "idToken": str(token_payload.get("id_token") or existing_session.get("idToken") or ""),
        "accessExpiresAt": current_unix_timestamp() + max(int(token_payload.get("expires_in", 0) or 0), 1),
        "refreshExpiresAt": current_unix_timestamp() + max(int(token_payload.get("refresh_expires_in", 0) or 0), 1),
    }

    with AUTH_LOCK:
        ACTIVE_SESSIONS[session_id] = refreshed_session

    return refreshed_session


def remove_session(session_id: str | None) -> None:
    if not session_id:
        return

    with AUTH_LOCK:
        ACTIVE_SESSIONS.pop(session_id, None)


def get_cookie_value(cookie_header: str | None, name: str) -> str | None:
    if not cookie_header:
        return None

    cookie = SimpleCookie()
    cookie.load(cookie_header)
    morsel = cookie.get(name)
    return morsel.value if morsel else None


def build_session_cookie(value: str) -> str:
    cookie = SimpleCookie()
    cookie[SESSION_COOKIE_NAME] = value
    morsel = cookie[SESSION_COOKIE_NAME]
    morsel["path"] = "/"
    morsel["httponly"] = True
    morsel["samesite"] = "Lax"
    if KEYCLOAK_REDIRECT_URI.startswith("https://"):
        morsel["secure"] = True
    return morsel.OutputString()


def build_expired_session_cookie() -> str:
    cookie = SimpleCookie()
    cookie[SESSION_COOKIE_NAME] = ""
    morsel = cookie[SESSION_COOKIE_NAME]
    morsel["path"] = "/"
    morsel["httponly"] = True
    morsel["samesite"] = "Lax"
    morsel["expires"] = "Thu, 01 Jan 1970 00:00:00 GMT"
    morsel["max-age"] = "0"
    if KEYCLOAK_REDIRECT_URI.startswith("https://"):
        morsel["secure"] = True
    return morsel.OutputString()


def get_active_session(session_id: str | None) -> tuple[str | None, dict[str, Any] | None]:
    cleanup_auth_state()
    if not session_id:
        return None, None

    with AUTH_LOCK:
        session = ACTIVE_SESSIONS.get(session_id)

    if session is None:
        return session_id, None

    now = current_unix_timestamp()
    if int(session.get("accessExpiresAt", 0)) > now + SESSION_REFRESH_SKEW_SECONDS:
        return session_id, session

    refresh_token = str(session.get("refreshToken") or "")
    refresh_expires_at = int(session.get("refreshExpiresAt", 0) or 0)
    if not refresh_token or refresh_expires_at <= now:
        remove_session(session_id)
        return session_id, None

    try:
        refreshed_tokens = refresh_tokens(refresh_token)
    except AuthenticationError:
        remove_session(session_id)
        return session_id, None

    return session_id, update_session(session_id, refreshed_tokens, session)


def get_connection() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def ensure_database() -> None:
    with get_connection() as connection:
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
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list_id ON shopping_list_items(shopping_list_id)"
        )

        now = current_timestamp()
        rows = connection.execute(
            """
            SELECT DISTINCT TRIM(storage_zone) AS name
            FROM items
            WHERE TRIM(storage_zone) <> ''
            """
        ).fetchall()
        connection.executemany(
            """
            INSERT OR IGNORE INTO zones (name, floor, room, details, created_at, updated_at)
            VALUES (?, '', '', '', ?, ?)
            """,
            [(str(row["name"]), now, now) for row in rows],
        )
        connection.commit()


def parse_positive_number(value: Any, field_name: str) -> float:
    if value in (None, ""):
        raise ValidationError(f"{field_name} is required.")

    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise ValidationError(f"{field_name} must be a number.") from error

    if number < 0:
        raise ValidationError(f"{field_name} must be zero or greater.")

    return round(number, 2)


def clean_text(value: Any, field_name: str, *, required: bool = False, max_length: int = 120) -> str:
    text = "" if value is None else str(value).strip()
    if required and not text:
        raise ValidationError(f"{field_name} is required.")
    if len(text) > max_length:
        raise ValidationError(f"{field_name} must be at most {max_length} characters.")
    return text


def parse_best_before(value: Any) -> str | None:
    if value in (None, ""):
        return None

    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError as error:
        raise ValidationError("best_before must use YYYY-MM-DD format.") from error


def parse_boolean(value: Any, field_name: str) -> bool:
    if isinstance(value, bool):
        return value

    if isinstance(value, int) and value in {0, 1}:
        return bool(value)

    normalized = str(value).strip().lower()
    if normalized in {"true", "1", "yes", "on"}:
        return True
    if normalized in {"false", "0", "no", "off"}:
        return False

    raise ValidationError(f"{field_name} must be a boolean.")


def normalize_category(value: Any) -> str:
    category = clean_text(value or "General", "category", max_length=40)
    if not category:
        return "General"
    return category.title()


def normalize_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    allowed_fields = {
        "name",
        "category",
        "storage_zone",
        "quantity",
        "unit",
        "minimum_quantity",
        "best_before",
        "notes",
    }
    unexpected = sorted(set(payload) - allowed_fields)
    if unexpected:
        names = ", ".join(unexpected)
        raise ValidationError(f"Unexpected field(s): {names}.")

    normalized: dict[str, Any] = {}

    if not partial or "name" in payload:
        normalized["name"] = clean_text(payload.get("name"), "name", required=True)

    if not partial or "category" in payload:
        normalized["category"] = normalize_category(payload.get("category"))

    if not partial or "storage_zone" in payload:
        normalized["storage_zone"] = clean_text(
            payload.get("storage_zone"),
            "storage_zone",
            required=not partial,
            max_length=MAX_ZONE_NAME_LENGTH,
        )

    if not partial or "quantity" in payload:
        quantity_value = payload.get("quantity", 1)
        normalized["quantity"] = parse_positive_number(quantity_value, "quantity")

    if not partial or "unit" in payload:
        unit = clean_text(payload.get("unit") or "pcs", "unit", max_length=20)
        normalized["unit"] = unit or "pcs"

    if not partial or "minimum_quantity" in payload:
        minimum_value = payload.get("minimum_quantity", 0)
        if minimum_value in ("", None):
            minimum_value = 0
        normalized["minimum_quantity"] = parse_positive_number(minimum_value, "minimum_quantity")

    if not partial or "best_before" in payload:
        normalized["best_before"] = parse_best_before(payload.get("best_before"))

    if not partial or "notes" in payload:
        normalized["notes"] = clean_text(payload.get("notes") or "", "notes", max_length=MAX_NOTE_LENGTH)

    return normalized


def normalize_zone_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    allowed_fields = {"name", "floor", "room", "details"}
    unexpected = sorted(set(payload) - allowed_fields)
    if unexpected:
        names = ", ".join(unexpected)
        raise ValidationError(f"Unexpected field(s): {names}.")

    normalized: dict[str, Any] = {}

    if not partial or "name" in payload:
        normalized["name"] = clean_text(payload.get("name"), "name", required=True, max_length=MAX_ZONE_NAME_LENGTH)

    if not partial or "floor" in payload:
        normalized["floor"] = clean_text(payload.get("floor") or "", "floor", max_length=MAX_ZONE_FLOOR_LENGTH)

    if not partial or "room" in payload:
        normalized["room"] = clean_text(payload.get("room") or "", "room", max_length=MAX_ZONE_ROOM_LENGTH)

    if not partial or "details" in payload:
        normalized["details"] = clean_text(payload.get("details") or "", "details", max_length=MAX_ZONE_DETAILS_LENGTH)

    return normalized


def normalize_shopping_list_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    allowed_fields = {"name", "notes"}
    unexpected = sorted(set(payload) - allowed_fields)
    if unexpected:
        names = ", ".join(unexpected)
        raise ValidationError(f"Unexpected field(s): {names}.")

    normalized: dict[str, Any] = {}

    if not partial or "name" in payload:
        normalized["name"] = clean_text(
            payload.get("name"),
            "name",
            required=True,
            max_length=MAX_SHOPPING_LIST_NAME_LENGTH,
        )

    if not partial or "notes" in payload:
        normalized["notes"] = clean_text(
            payload.get("notes") or "",
            "notes",
            max_length=MAX_SHOPPING_LIST_NOTE_LENGTH,
        )

    return normalized


def normalize_shopping_list_entry_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    allowed_fields = {"name", "amount", "unit", "details", "notes", "is_checked"}
    unexpected = sorted(set(payload) - allowed_fields)
    if unexpected:
        names = ", ".join(unexpected)
        raise ValidationError(f"Unexpected field(s): {names}.")

    normalized: dict[str, Any] = {}

    if not partial or "name" in payload:
        normalized["name"] = clean_text(payload.get("name"), "name", required=True)

    if not partial or "amount" in payload:
        normalized["amount"] = clean_text(
            payload.get("amount") or "",
            "amount",
            max_length=MAX_SHOPPING_ENTRY_AMOUNT_LENGTH,
        )

    if not partial or "unit" in payload:
        normalized["unit"] = clean_text(
            payload.get("unit") or "",
            "unit",
            max_length=MAX_SHOPPING_ENTRY_UNIT_LENGTH,
        )

    if not partial or "details" in payload:
        normalized["details"] = clean_text(
            payload.get("details") or "",
            "details",
            max_length=MAX_SHOPPING_ENTRY_DETAILS_LENGTH,
        )

    if not partial or "notes" in payload:
        normalized["notes"] = clean_text(payload.get("notes") or "", "notes", max_length=MAX_NOTE_LENGTH)

    if not partial or "is_checked" in payload:
        normalized["is_checked"] = parse_boolean(payload.get("is_checked", False), "is_checked")

    return normalized


def resolve_storage_zone(connection: sqlite3.Connection, zone_name: str) -> str:
    row = connection.execute(
        "SELECT name FROM zones WHERE LOWER(name) = LOWER(?)",
        (zone_name,),
    ).fetchone()
    if row is None:
        raise ValidationError("storage_zone must match an existing zone.")
    return str(row["name"])


def row_to_zone(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "floor": row["floor"],
        "room": row["room"],
        "details": row["details"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def row_to_item(row: sqlite3.Row) -> dict[str, Any]:
    today = date.today()
    best_before = row["best_before"]
    expiry_state = "none"
    days_until_expiry: int | None = None

    if best_before:
        expiry_date = date.fromisoformat(best_before)
        days_until_expiry = (expiry_date - today).days
        if days_until_expiry < 0:
            expiry_state = "expired"
        elif days_until_expiry <= EXPIRY_WARNING_DAYS:
            expiry_state = "expiring"
        else:
            expiry_state = "fresh"

    minimum_quantity = float(row["minimum_quantity"])
    quantity = float(row["quantity"])
    is_low_stock = quantity <= minimum_quantity if minimum_quantity > 0 else False

    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "storageZone": row["storage_zone"],
        "quantity": quantity,
        "unit": row["unit"],
        "minimumQuantity": minimum_quantity,
        "bestBefore": best_before,
        "notes": row["notes"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "expiryState": expiry_state,
        "daysUntilExpiry": days_until_expiry,
        "isLowStock": is_low_stock,
        "isTrackedCategory": row["category"] in ALLOWED_CATEGORIES,
    }


def row_to_shopping_list_item(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "shoppingListId": row["shopping_list_id"],
        "name": row["name"],
        "amount": row["amount"],
        "unit": row["unit"],
        "details": row["details"],
        "notes": row["notes"],
        "isChecked": bool(row["is_checked"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def build_shopping_list_payload(row: sqlite3.Row, items: list[dict[str, Any]]) -> dict[str, Any]:
    checked_items = sum(1 for item in items if item["isChecked"])
    return {
        "id": row["id"],
        "name": row["name"],
        "notes": row["notes"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "totalItems": len(items),
        "checkedItems": checked_items,
        "pendingItems": len(items) - checked_items,
        "items": items,
    }


def get_zone(zone_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute("SELECT * FROM zones WHERE id = ?", (zone_id,)).fetchone()
    return row_to_zone(row) if row else None


def fetch_zones() -> list[dict[str, Any]]:
    with get_connection() as connection:
        rows = connection.execute("SELECT * FROM zones ORDER BY LOWER(name) ASC").fetchall()
    return [row_to_zone(row) for row in rows]


def get_item(item_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    return row_to_item(row) if row else None


def fetch_shopping_list_items_map(
    connection: sqlite3.Connection, shopping_list_ids: list[int]
) -> dict[int, list[dict[str, Any]]]:
    if not shopping_list_ids:
        return {}

    placeholders = ", ".join("?" for _ in shopping_list_ids)
    rows = connection.execute(
        f"""
        SELECT *
        FROM shopping_list_items
        WHERE shopping_list_id IN ({placeholders})
        ORDER BY is_checked ASC, updated_at DESC, LOWER(name) ASC
        """,
        shopping_list_ids,
    ).fetchall()

    grouped: dict[int, list[dict[str, Any]]] = {shopping_list_id: [] for shopping_list_id in shopping_list_ids}
    for row in rows:
        grouped[int(row["shopping_list_id"])].append(row_to_shopping_list_item(row))
    return grouped


def get_shopping_list(shopping_list_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute(
            "SELECT * FROM shopping_lists WHERE id = ?",
            (shopping_list_id,),
        ).fetchone()
        if row is None:
            return None

        items = fetch_shopping_list_items_map(connection, [shopping_list_id]).get(shopping_list_id, [])
    return build_shopping_list_payload(row, items)


def fetch_shopping_lists() -> list[dict[str, Any]]:
    with get_connection() as connection:
        rows = connection.execute(
            """
            SELECT *
            FROM shopping_lists
            ORDER BY updated_at DESC, created_at DESC, LOWER(name) ASC
            """
        ).fetchall()
        shopping_list_ids = [int(row["id"]) for row in rows]
        items_by_list = fetch_shopping_list_items_map(connection, shopping_list_ids)

    return [build_shopping_list_payload(row, items_by_list.get(int(row["id"]), [])) for row in rows]


def get_shopping_list_item(shopping_item_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute(
            "SELECT * FROM shopping_list_items WHERE id = ?",
            (shopping_item_id,),
        ).fetchone()
    return row_to_shopping_list_item(row) if row else None


def touch_shopping_list(connection: sqlite3.Connection, shopping_list_id: int, timestamp: str) -> None:
    connection.execute(
        "UPDATE shopping_lists SET updated_at = ? WHERE id = ?",
        (timestamp, shopping_list_id),
    )


def matches_status(item: dict[str, Any], status: str) -> bool:
    if status == "all":
        return True
    if status == "low":
        return item["isLowStock"]
    if status == "expired":
        return item["expiryState"] == "expired"
    if status == "expiring":
        return item["expiryState"] == "expiring"
    if status == "fresh":
        return item["expiryState"] == "fresh" and not item["isLowStock"]
    return True


def fetch_items(filters: dict[str, str] | None = None) -> list[dict[str, Any]]:
    filters = filters or {}
    search = filters.get("search", "").strip().lower()
    category = filters.get("category", "all").strip().lower()
    location = filters.get("location", "all").strip().lower()
    status = filters.get("status", "all").strip().lower()

    query = "SELECT * FROM items"
    clauses: list[str] = []
    parameters: list[str] = []

    if search:
        search_pattern = f"%{search}%"
        clauses.append(
            """
            (
                LOWER(name) LIKE ?
                OR LOWER(category) LIKE ?
                OR LOWER(storage_zone) LIKE ?
                OR LOWER(unit) LIKE ?
                OR LOWER(notes) LIKE ?
                OR LOWER(COALESCE(best_before, '')) LIKE ?
                OR LOWER(CAST(quantity AS TEXT)) LIKE ?
                OR LOWER(CAST(minimum_quantity AS TEXT)) LIKE ?
            )
            """
        )
        parameters.extend([search_pattern] * 8)

    if category and category != "all":
        clauses.append("LOWER(category) = ?")
        parameters.append(category)

    if location and location != "all":
        clauses.append("LOWER(storage_zone) = ?")
        parameters.append(location)

    if clauses:
        query += " WHERE " + " AND ".join(clauses)

    query += " ORDER BY CASE WHEN best_before IS NULL THEN 1 ELSE 0 END, best_before ASC, LOWER(name) ASC"

    with get_connection() as connection:
        rows = connection.execute(query, parameters).fetchall()

    items = [row_to_item(row) for row in rows]
    return [item for item in items if matches_status(item, status)]


def create_item(payload: dict[str, Any]) -> dict[str, Any]:
    item = normalize_payload(payload)
    now = current_timestamp()

    with get_connection() as connection:
        item["storage_zone"] = resolve_storage_zone(connection, str(item["storage_zone"]))
        cursor = connection.execute(
            """
            INSERT INTO items (
                name,
                category,
                storage_zone,
                quantity,
                unit,
                minimum_quantity,
                best_before,
                notes,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["name"],
                item["category"],
                item["storage_zone"],
                item["quantity"],
                item["unit"],
                item["minimum_quantity"],
                item["best_before"],
                item["notes"],
                now,
                now,
            ),
        )
        connection.commit()
        item_id = int(cursor.lastrowid)

    created_item = get_item(item_id)
    if created_item is None:
        raise RuntimeError("Failed to load the created item.")
    return created_item


def update_item(item_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    updates = normalize_payload(payload, partial=True)
    if not updates:
        raise ValidationError("Provide at least one field to update.")

    updates["updated_at"] = current_timestamp()

    with get_connection() as connection:
        if "storage_zone" in updates:
            updates["storage_zone"] = resolve_storage_zone(connection, str(updates["storage_zone"]))

        assignments = ", ".join(f"{column} = ?" for column in updates)
        parameters = list(updates.values()) + [item_id]
        cursor = connection.execute(
            f"UPDATE items SET {assignments} WHERE id = ?",
            parameters,
        )
        connection.commit()

    if cursor.rowcount == 0:
        return None
    return get_item(item_id)


def delete_item(item_id: int) -> bool:
    with get_connection() as connection:
        cursor = connection.execute("DELETE FROM items WHERE id = ?", (item_id,))
        connection.commit()
    return cursor.rowcount > 0


def adjust_quantity(item_id: int, delta: float) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute(
            "SELECT quantity FROM items WHERE id = ?",
            (item_id,),
        ).fetchone()

        if row is None:
            return None

        next_quantity = max(0.0, round(float(row["quantity"]) + delta, 2))
        connection.execute(
            "UPDATE items SET quantity = ?, updated_at = ? WHERE id = ?",
            (next_quantity, current_timestamp(), item_id),
        )
        connection.commit()

    return get_item(item_id)


def create_zone(payload: dict[str, Any]) -> dict[str, Any]:
    zone = normalize_zone_payload(payload)
    now = current_timestamp()

    with get_connection() as connection:
        existing = connection.execute(
            "SELECT id FROM zones WHERE LOWER(name) = LOWER(?)",
            (zone["name"],),
        ).fetchone()
        if existing is not None:
            raise ValidationError("Zone name already exists.")

        cursor = connection.execute(
            """
            INSERT INTO zones (name, floor, room, details, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                zone["name"],
                zone["floor"],
                zone["room"],
                zone["details"],
                now,
                now,
            ),
        )
        connection.commit()
        zone_id = int(cursor.lastrowid)

    created_zone = get_zone(zone_id)
    if created_zone is None:
        raise RuntimeError("Failed to load the created zone.")
    return created_zone


def update_zone(zone_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    updates = normalize_zone_payload(payload, partial=True)
    if not updates:
        raise ValidationError("Provide at least one field to update.")

    updated_at = current_timestamp()

    with get_connection() as connection:
        current_zone = connection.execute("SELECT * FROM zones WHERE id = ?", (zone_id,)).fetchone()
        if current_zone is None:
            return None

        next_name = str(updates.get("name") or current_zone["name"])
        duplicate = connection.execute(
            "SELECT id FROM zones WHERE id <> ? AND LOWER(name) = LOWER(?)",
            (zone_id, next_name),
        ).fetchone()
        if duplicate is not None:
            raise ValidationError("Zone name already exists.")

        previous_name = str(current_zone["name"])
        updates["updated_at"] = updated_at
        assignments = ", ".join(f"{column} = ?" for column in updates)
        parameters = list(updates.values()) + [zone_id]
        connection.execute(
            f"UPDATE zones SET {assignments} WHERE id = ?",
            parameters,
        )

        if "name" in updates and next_name.lower() != previous_name.lower():
            connection.execute(
                """
                UPDATE items
                SET storage_zone = ?, updated_at = ?
                WHERE LOWER(storage_zone) = LOWER(?)
                """,
                (next_name, updated_at, previous_name),
            )
        elif "name" in updates and next_name != previous_name:
            connection.execute(
                """
                UPDATE items
                SET storage_zone = ?, updated_at = ?
                WHERE storage_zone = ?
                """,
                (next_name, updated_at, previous_name),
            )

        connection.commit()

    return get_zone(zone_id)


def delete_zone(zone_id: int) -> bool:
    with get_connection() as connection:
        zone_row = connection.execute("SELECT name FROM zones WHERE id = ?", (zone_id,)).fetchone()
        if zone_row is None:
            return False

        assigned_items = connection.execute(
            "SELECT COUNT(*) AS total FROM items WHERE LOWER(storage_zone) = LOWER(?)",
            (str(zone_row["name"]),),
        ).fetchone()
        if assigned_items is not None and int(assigned_items["total"]) > 0:
            raise ValidationError("Zone cannot be deleted while pantry items are assigned to it.")

        cursor = connection.execute("DELETE FROM zones WHERE id = ?", (zone_id,))
        connection.commit()
    return cursor.rowcount > 0


def create_shopping_list(payload: dict[str, Any]) -> dict[str, Any]:
    shopping_list = normalize_shopping_list_payload(payload)
    now = current_timestamp()

    with get_connection() as connection:
        cursor = connection.execute(
            """
            INSERT INTO shopping_lists (name, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            """,
            (shopping_list["name"], shopping_list["notes"], now, now),
        )
        connection.commit()
        shopping_list_id = int(cursor.lastrowid)

    created_list = get_shopping_list(shopping_list_id)
    if created_list is None:
        raise RuntimeError("Failed to load the created shopping list.")
    return created_list


def update_shopping_list(shopping_list_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    updates = normalize_shopping_list_payload(payload, partial=True)
    if not updates:
        raise ValidationError("Provide at least one field to update.")

    updates["updated_at"] = current_timestamp()

    with get_connection() as connection:
        assignments = ", ".join(f"{column} = ?" for column in updates)
        parameters = list(updates.values()) + [shopping_list_id]
        cursor = connection.execute(
            f"UPDATE shopping_lists SET {assignments} WHERE id = ?",
            parameters,
        )
        connection.commit()

    if cursor.rowcount == 0:
        return None
    return get_shopping_list(shopping_list_id)


def delete_shopping_list(shopping_list_id: int) -> bool:
    with get_connection() as connection:
        connection.execute(
            "DELETE FROM shopping_list_items WHERE shopping_list_id = ?",
            (shopping_list_id,),
        )
        cursor = connection.execute(
            "DELETE FROM shopping_lists WHERE id = ?",
            (shopping_list_id,),
        )
        connection.commit()
    return cursor.rowcount > 0


def create_shopping_list_item(shopping_list_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    shopping_item = normalize_shopping_list_entry_payload(payload)
    now = current_timestamp()

    with get_connection() as connection:
        shopping_list_row = connection.execute(
            "SELECT id FROM shopping_lists WHERE id = ?",
            (shopping_list_id,),
        ).fetchone()
        if shopping_list_row is None:
            return None

        cursor = connection.execute(
            """
            INSERT INTO shopping_list_items (
                shopping_list_id,
                name,
                amount,
                unit,
                details,
                notes,
                is_checked,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                shopping_list_id,
                shopping_item["name"],
                shopping_item["amount"],
                shopping_item["unit"],
                shopping_item["details"],
                shopping_item["notes"],
                int(shopping_item["is_checked"]),
                now,
                now,
            ),
        )
        touch_shopping_list(connection, shopping_list_id, now)
        connection.commit()
        shopping_item_id = int(cursor.lastrowid)

    created_item = get_shopping_list_item(shopping_item_id)
    if created_item is None:
        raise RuntimeError("Failed to load the created shopping list item.")
    return created_item


def update_shopping_list_item(shopping_item_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
    updates = normalize_shopping_list_entry_payload(payload, partial=True)
    if not updates:
        raise ValidationError("Provide at least one field to update.")

    updated_at = current_timestamp()

    with get_connection() as connection:
        current_item = connection.execute(
            "SELECT shopping_list_id FROM shopping_list_items WHERE id = ?",
            (shopping_item_id,),
        ).fetchone()
        if current_item is None:
            return None

        updates["updated_at"] = updated_at
        assignments = ", ".join(f"{column} = ?" for column in updates)
        parameters = list(updates.values()) + [shopping_item_id]
        connection.execute(
            f"UPDATE shopping_list_items SET {assignments} WHERE id = ?",
            parameters,
        )
        touch_shopping_list(connection, int(current_item["shopping_list_id"]), updated_at)
        connection.commit()

    return get_shopping_list_item(shopping_item_id)


def delete_shopping_list_item(shopping_item_id: int) -> bool:
    updated_at = current_timestamp()

    with get_connection() as connection:
        current_item = connection.execute(
            "SELECT shopping_list_id FROM shopping_list_items WHERE id = ?",
            (shopping_item_id,),
        ).fetchone()
        if current_item is None:
            return False

        cursor = connection.execute(
            "DELETE FROM shopping_list_items WHERE id = ?",
            (shopping_item_id,),
        )
        touch_shopping_list(connection, int(current_item["shopping_list_id"]), updated_at)
        connection.commit()

    return cursor.rowcount > 0


def compute_overview(items: list[dict[str, Any]]) -> dict[str, Any]:
    total_items = len(items)
    expired_items = [item for item in items if item["expiryState"] == "expired"]
    expiring_items = [item for item in items if item["expiryState"] == "expiring"]
    low_stock_items = [item for item in items if item["isLowStock"]]
    urgent_ids = {item["id"] for item in expired_items + expiring_items + low_stock_items}
    storage_zones = [zone["name"] for zone in fetch_zones()]
    categories = sorted({item["category"] for item in items})

    alerts: list[dict[str, str]] = []
    for item in expired_items[:2]:
        alerts.append(
            {
                "tone": "danger",
                "title": f"{item['name']} is past its date",
                "detail": f"Stored in {item['storageZone']}. Remove it or use it immediately.",
            }
        )
    for item in expiring_items[:3]:
        days = item["daysUntilExpiry"]
        day_label = "today" if days == 0 else f"in {days} day{'s' if days != 1 else ''}"
        alerts.append(
            {
                "tone": "warning",
                "title": f"{item['name']} should be used {day_label}",
                "detail": f"Best before {item['bestBefore']} in {item['storageZone']}.",
            }
        )
    for item in low_stock_items[:3]:
        alerts.append(
            {
                "tone": "calm",
                "title": f"{item['name']} is at reserve level",
                "detail": f"{item['quantity']} {item['unit']} left, target is {item['minimumQuantity']} {item['unit']}.",
            }
        )

    return {
        "stats": {
            "totalItems": total_items,
            "expiredItems": len(expired_items),
            "expiringSoon": len(expiring_items),
            "lowStockItems": len(low_stock_items),
            "urgentItems": len(urgent_ids),
            "storageZonesUsed": len(storage_zones),
        },
        "categories": categories,
        "storageZones": storage_zones,
        "alerts": alerts[:6],
    }


def build_auth_config(session: dict[str, Any] | None = None) -> dict[str, Any]:
    enabled = bool(KEYCLOAK_URL and KEYCLOAK_REALM and KEYCLOAK_CLIENT_ID and KEYCLOAK_REDIRECT_URI)
    realm_url = build_realm_url() if enabled else ""

    return {
        "enabled": enabled,
        "authenticated": session is not None,
        "keycloakUrl": KEYCLOAK_URL,
        "realm": KEYCLOAK_REALM,
        "clientId": KEYCLOAK_CLIENT_ID,
        "redirectUri": KEYCLOAK_REDIRECT_URI,
        "realmUrl": realm_url,
        "loginUrl": "/auth/login",
        "logoutUrl": "/auth/logout",
        "appUrl": "/",
        "user": session["user"] if session else None,
    }


class MonuraRequestHandler(BaseHTTPRequestHandler):
    server_version = "Monura/1.0"

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def get_authenticated_session(self) -> tuple[str | None, dict[str, Any] | None]:
        session_cookie = get_cookie_value(self.headers.get("Cookie"), SESSION_COOKIE_NAME)
        return get_active_session(session_cookie)

    def redirect(self, location: str, *, extra_headers: list[tuple[str, str]] | None = None) -> None:
        self.send_response(HTTPStatus.FOUND)
        self.send_header("Location", location)
        for header_name, header_value in extra_headers or []:
            self.send_header(header_name, header_value)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def redirect_to_login(
        self,
        *,
        next_path: str | None = None,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        target_path = sanitize_next_path(next_path or self.path or "/")
        query = urlencode({"next": target_path}) if target_path != "/" else ""
        location = f"/login{f'?{query}' if query else ''}"
        self.redirect(location, extra_headers=extra_headers)

    def require_authenticated_session(self, *, api: bool, next_path: str | None = None) -> tuple[str, dict[str, Any]] | None:
        session_id, session = self.get_authenticated_session()
        if session_id and session is None:
            remove_session(session_id)
            stale_cookie = [("Set-Cookie", build_expired_session_cookie())]
        else:
            stale_cookie = []

        if session_id and session is not None:
            return session_id, session

        if api:
            self.send_json(
                HTTPStatus.UNAUTHORIZED,
                {"error": "Authentication required.", "loginUrl": "/login"},
                extra_headers=stale_cookie,
            )
            return None

        self.redirect_to_login(next_path=next_path, extra_headers=stale_cookie)
        return None

    def handle_auth_login(self, parsed: Any) -> None:
        query = parse_qs(parsed.query)
        next_path = sanitize_next_path(query.get("next", ["/"])[0])
        session_id, session = self.get_authenticated_session()
        if session_id and session is None:
            remove_session(session_id)
        if session is not None:
            self.redirect(next_path)
            return

        state = secrets.token_urlsafe(24)
        code_verifier = build_code_verifier()
        code_challenge = build_code_challenge(code_verifier)
        store_pending_auth(state, code_verifier, next_path)
        self.redirect(build_authorization_url(state, code_challenge))

    def handle_auth_callback(self, parsed: Any) -> None:
        query = parse_qs(parsed.query)
        error = query.get("error", [""])[0].strip()
        if error:
            safe_error = str(error).replace(" ", "_")
            self.redirect(f"/login?{urlencode({'error': safe_error})}")
            return

        code = query.get("code", [""])[0].strip()
        state = query.get("state", [""])[0].strip()
        if not code or not state:
            self.redirect(f"/login?{urlencode({'error': 'missing_callback_parameters'})}")
            return

        pending_auth = pop_pending_auth(state)
        if pending_auth is None:
            self.redirect(f"/login?{urlencode({'error': 'invalid_or_expired_login_state'})}")
            return

        try:
            token_payload = exchange_authorization_code(code, str(pending_auth["codeVerifier"]))
            user_profile = build_user_profile(token_payload)
        except AuthenticationError as error:
            safe_error = str(error.message).replace(" ", "_")
            self.redirect(f"/login?{urlencode({'error': safe_error})}")
            return

        session_id = create_session(token_payload, user_profile)
        next_path = sanitize_next_path(str(pending_auth.get("nextPath") or "/"))
        self.redirect(next_path, extra_headers=[("Set-Cookie", build_session_cookie(session_id))])

    def handle_auth_logout(self) -> None:
        session_id = get_cookie_value(self.headers.get("Cookie"), SESSION_COOKIE_NAME)
        _, session = get_active_session(session_id)
        remove_session(session_id)
        logout_location = build_logout_url(str(session.get("idToken") or "")) if session else "/login?logout=1"
        self.redirect(logout_location, extra_headers=[("Set-Cookie", build_expired_session_cookie())])

    def send_session_payload(self, session: dict[str, Any]) -> None:
        self.send_json(
            HTTPStatus.OK,
            {
                "authenticated": True,
                "user": session["user"],
                "logoutUrl": "/auth/logout",
            },
        )

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self.send_json(HTTPStatus.OK, {"status": "ok"})
            return

        if path == "/auth/login":
            self.handle_auth_login(parsed)
            return

        if path == "/auth/callback":
            self.handle_auth_callback(parsed)
            return

        if path == "/auth/logout":
            self.handle_auth_logout()
            return

        if path == "/api/auth-config":
            _, session = self.get_authenticated_session()
            self.send_json(HTTPStatus.OK, build_auth_config(session))
            return

        if path == "/api/session":
            session_data = self.require_authenticated_session(api=True, next_path=path)
            if session_data is None:
                return

            _, session = session_data
            self.send_session_payload(session)
            return

        if path.startswith("/api/"):
            session_data = self.require_authenticated_session(api=True, next_path=path)
            if session_data is None:
                return

        if path == "/api/items":
            query = parse_qs(parsed.query)
            filters = {
                "search": query.get("search", [""])[0],
                "category": query.get("category", ["all"])[0],
                "location": query.get("location", ["all"])[0],
                "status": query.get("status", ["all"])[0],
            }
            self.send_json(HTTPStatus.OK, {"items": fetch_items(filters)})
            return

        if path == "/api/zones":
            self.send_json(HTTPStatus.OK, {"zones": fetch_zones()})
            return

        if path == "/api/shopping-lists":
            self.send_json(HTTPStatus.OK, {"lists": fetch_shopping_lists()})
            return

        if path == "/api/overview":
            self.send_json(HTTPStatus.OK, compute_overview(fetch_items()))
            return

        self.serve_frontend_asset(path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path_parts = [part for part in parsed.path.split("/") if part]

        if parsed.path.startswith("/api/"):
            session_data = self.require_authenticated_session(api=True, next_path=parsed.path)
            if session_data is None:
                return

        if path_parts == ["api", "items"]:
            payload = self.read_json_body()
            created_item = create_item(payload)
            self.send_json(HTTPStatus.CREATED, {"item": created_item})
            return

        if path_parts == ["api", "zones"]:
            payload = self.read_json_body()
            created_zone = create_zone(payload)
            self.send_json(HTTPStatus.CREATED, {"zone": created_zone})
            return

        if path_parts == ["api", "shopping-lists"]:
            payload = self.read_json_body()
            created_list = create_shopping_list(payload)
            self.send_json(HTTPStatus.CREATED, {"list": created_list})
            return

        if len(path_parts) == 4 and path_parts[:2] == ["api", "shopping-lists"] and path_parts[3] == "items":
            shopping_list_id = self.parse_shopping_list_id(path_parts[2])
            payload = self.read_json_body()
            created_item = create_shopping_list_item(shopping_list_id, payload)
            if created_item is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Shopping list not found."})
                return

            self.send_json(HTTPStatus.CREATED, {"item": created_item})
            return

        if len(path_parts) == 4 and path_parts[:2] == ["api", "items"] and path_parts[3] == "adjust":
            item_id = self.parse_item_id(path_parts[2])
            payload = self.read_json_body()
            delta = payload.get("delta")
            try:
                amount = float(delta)
            except (TypeError, ValueError) as error:
                raise ValidationError("delta must be a number.") from error

            adjusted_item = adjust_quantity(item_id, amount)
            if adjusted_item is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Item not found."})
                return

            self.send_json(HTTPStatus.OK, {"item": adjusted_item})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Route not found."})

    def do_PUT(self) -> None:
        if self.path.startswith("/api/") and self.require_authenticated_session(api=True, next_path=self.path) is None:
            return
        self.handle_update()

    def do_PATCH(self) -> None:
        if self.path.startswith("/api/") and self.require_authenticated_session(api=True, next_path=self.path) is None:
            return
        self.handle_update()

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path_parts = [part for part in parsed.path.split("/") if part]

        if parsed.path.startswith("/api/"):
            session_data = self.require_authenticated_session(api=True, next_path=parsed.path)
            if session_data is None:
                return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "items"]:
            item_id = self.parse_item_id(path_parts[2])
            deleted = delete_item(item_id)
            if not deleted:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Item not found."})
                return

            self.send_json(HTTPStatus.OK, {"deleted": True})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "zones"]:
            zone_id = self.parse_zone_id(path_parts[2])
            deleted = delete_zone(zone_id)
            if not deleted:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Zone not found."})
                return

            self.send_json(HTTPStatus.OK, {"deleted": True})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "shopping-lists"]:
            shopping_list_id = self.parse_shopping_list_id(path_parts[2])
            deleted = delete_shopping_list(shopping_list_id)
            if not deleted:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Shopping list not found."})
                return

            self.send_json(HTTPStatus.OK, {"deleted": True})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "shopping-items"]:
            shopping_item_id = self.parse_shopping_item_id(path_parts[2])
            deleted = delete_shopping_list_item(shopping_item_id)
            if not deleted:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Shopping item not found."})
                return

            self.send_json(HTTPStatus.OK, {"deleted": True})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Route not found."})

    def handle_one_request(self) -> None:
        try:
            super().handle_one_request()
        except ValidationError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": error.message})
        except AuthenticationError as error:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": error.message})
        except Exception as error:  # pragma: no cover - fallback error path
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})

    def handle_update(self) -> None:
        parsed = urlparse(self.path)
        path_parts = [part for part in parsed.path.split("/") if part]

        if len(path_parts) == 3 and path_parts[:2] == ["api", "items"]:
            item_id = self.parse_item_id(path_parts[2])
            payload = self.read_json_body()
            item = update_item(item_id, payload)
            if item is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Item not found."})
                return

            self.send_json(HTTPStatus.OK, {"item": item})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "zones"]:
            zone_id = self.parse_zone_id(path_parts[2])
            payload = self.read_json_body()
            zone = update_zone(zone_id, payload)
            if zone is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Zone not found."})
                return

            self.send_json(HTTPStatus.OK, {"zone": zone})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "shopping-lists"]:
            shopping_list_id = self.parse_shopping_list_id(path_parts[2])
            payload = self.read_json_body()
            shopping_list = update_shopping_list(shopping_list_id, payload)
            if shopping_list is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Shopping list not found."})
                return

            self.send_json(HTTPStatus.OK, {"list": shopping_list})
            return

        if len(path_parts) == 3 and path_parts[:2] == ["api", "shopping-items"]:
            shopping_item_id = self.parse_shopping_item_id(path_parts[2])
            payload = self.read_json_body()
            shopping_item = update_shopping_list_item(shopping_item_id, payload)
            if shopping_item is None:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Shopping item not found."})
                return

            self.send_json(HTTPStatus.OK, {"item": shopping_item})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Route not found."})

    def parse_item_id(self, raw_value: str) -> int:
        try:
            item_id = int(raw_value)
        except ValueError as error:
            raise ValidationError("Item id must be an integer.") from error
        if item_id <= 0:
            raise ValidationError("Item id must be positive.")
        return item_id

    def parse_zone_id(self, raw_value: str) -> int:
        try:
            zone_id = int(raw_value)
        except ValueError as error:
            raise ValidationError("Zone id must be an integer.") from error
        if zone_id <= 0:
            raise ValidationError("Zone id must be positive.")
        return zone_id

    def parse_shopping_list_id(self, raw_value: str) -> int:
        try:
            shopping_list_id = int(raw_value)
        except ValueError as error:
            raise ValidationError("Shopping list id must be an integer.") from error
        if shopping_list_id <= 0:
            raise ValidationError("Shopping list id must be positive.")
        return shopping_list_id

    def parse_shopping_item_id(self, raw_value: str) -> int:
        try:
            shopping_item_id = int(raw_value)
        except ValueError as error:
            raise ValidationError("Shopping item id must be an integer.") from error
        if shopping_item_id <= 0:
            raise ValidationError("Shopping item id must be positive.")
        return shopping_item_id

    def read_json_body(self) -> dict[str, Any]:
        content_length = int(self.headers.get("Content-Length", "0"))
        if content_length <= 0:
            return {}

        raw_body = self.rfile.read(content_length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except json.JSONDecodeError as error:
            raise ValidationError("Request body must be valid JSON.") from error
        if not isinstance(payload, dict):
            raise ValidationError("Request body must be a JSON object.")
        return payload

    def is_public_frontend_request(self, request_path: str) -> bool:
        if request_path in PUBLIC_FRONTEND_PATHS:
            return True
        return request_path.startswith("/assets/")

    def serve_frontend_asset(self, request_path: str) -> None:
        request_path = unquote(request_path)

        if request_path in {"/login", "/login/"}:
            self.send_file(FRONTEND_DIR / "login.html")
            return

        relative_path = request_path.lstrip("/") or "index.html"
        asset_path = (FRONTEND_DIR / relative_path).resolve()

        if FRONTEND_DIR.resolve() not in asset_path.parents and asset_path != FRONTEND_DIR.resolve():
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Asset access denied."})
            return

        if asset_path.is_dir():
            asset_path = asset_path / "index.html"

        if not asset_path.exists():
            asset_path = FRONTEND_DIR / "index.html"

        protected_request = asset_path.name == "index.html" or not self.is_public_frontend_request(request_path)
        next_path = request_path if asset_path.name == "index.html" else "/"
        if protected_request and self.require_authenticated_session(api=False, next_path=next_path) is None:
            return

        self.send_file(asset_path)

    def send_file(self, path: Path, *, extra_headers: list[tuple[str, str]] | None = None) -> None:
        data = path.read_bytes()
        content_type, _ = mimetypes.guess_type(path.name)

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type or "application/octet-stream")
        for header_name, header_value in extra_headers or []:
            self.send_header(header_name, header_value)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_json(
        self,
        status: HTTPStatus,
        payload: dict[str, Any],
        *,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        for header_name, header_value in extra_headers or []:
            self.send_header(header_name, header_value)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def run() -> None:
    ensure_database()
    server = ThreadingHTTPServer((HOST, PORT), MonuraRequestHandler)
    print(f"Monura running on http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    run()
