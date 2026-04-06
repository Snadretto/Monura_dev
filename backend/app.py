from __future__ import annotations

import json
import mimetypes
import os
import sqlite3
from dataclasses import dataclass
from datetime import UTC, date, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"
DEFAULT_DB_PATH = ROOT_DIR / "data" / "food_storage.db"
DB_PATH = Path(os.environ.get("MONURA_DB_PATH", str(DEFAULT_DB_PATH)))
HOST = os.environ.get("MONURA_HOST", "0.0.0.0")
PORT = int(os.environ.get("MONURA_PORT", "8000"))
EXPIRY_WARNING_DAYS = 7
MAX_NOTE_LENGTH = 400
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


@dataclass
class ValidationError(Exception):
    message: str


def current_timestamp() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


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
        zone = clean_text(
            payload.get("storage_zone") or "Room Temperature",
            "storage_zone",
            max_length=60,
        )
        normalized["storage_zone"] = zone or "Room Temperature"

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


def get_item(item_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    return row_to_item(row) if row else None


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
            "(LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(storage_zone) LIKE ? OR LOWER(notes) LIKE ?)"
        )
        parameters.extend([search_pattern] * 4)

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

    assignments = ", ".join(f"{column} = ?" for column in updates)
    parameters = list(updates.values()) + [item_id]

    with get_connection() as connection:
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


def compute_overview(items: list[dict[str, Any]]) -> dict[str, Any]:
    total_items = len(items)
    expired_items = [item for item in items if item["expiryState"] == "expired"]
    expiring_items = [item for item in items if item["expiryState"] == "expiring"]
    low_stock_items = [item for item in items if item["isLowStock"]]
    urgent_ids = {item["id"] for item in expired_items + expiring_items + low_stock_items}
    storage_zones = sorted({item["storageZone"] for item in items})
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


class MonuraRequestHandler(BaseHTTPRequestHandler):
    server_version = "Monura/1.0"

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self.send_json(HTTPStatus.OK, {"status": "ok"})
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

        if path == "/api/overview":
            self.send_json(HTTPStatus.OK, compute_overview(fetch_items()))
            return

        self.serve_frontend_asset(path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path_parts = [part for part in parsed.path.split("/") if part]

        if path_parts == ["api", "items"]:
            payload = self.read_json_body()
            created_item = create_item(payload)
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
        self.handle_update()

    def do_PATCH(self) -> None:
        self.handle_update()

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path_parts = [part for part in parsed.path.split("/") if part]

        if len(path_parts) == 3 and path_parts[:2] == ["api", "items"]:
            item_id = self.parse_item_id(path_parts[2])
            deleted = delete_item(item_id)
            if not deleted:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Item not found."})
                return

            self.send_json(HTTPStatus.OK, {"deleted": True})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Route not found."})

    def handle_one_request(self) -> None:
        try:
            super().handle_one_request()
        except ValidationError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": error.message})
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

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Route not found."})

    def parse_item_id(self, raw_value: str) -> int:
        try:
            item_id = int(raw_value)
        except ValueError as error:
            raise ValidationError("Item id must be an integer.") from error
        if item_id <= 0:
            raise ValidationError("Item id must be positive.")
        return item_id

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

    def serve_frontend_asset(self, request_path: str) -> None:
        request_path = unquote(request_path)
        relative_path = request_path.lstrip("/") or "index.html"
        asset_path = (FRONTEND_DIR / relative_path).resolve()

        if FRONTEND_DIR.resolve() not in asset_path.parents and asset_path != FRONTEND_DIR.resolve():
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Asset access denied."})
            return

        if asset_path.is_dir():
            asset_path = asset_path / "index.html"

        if not asset_path.exists():
            asset_path = FRONTEND_DIR / "index.html"

        self.send_file(asset_path)

    def send_file(self, path: Path) -> None:
        data = path.read_bytes()
        content_type, _ = mimetypes.guess_type(path.name)

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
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
