from __future__ import annotations

import sqlite3
import unittest
from datetime import date, timedelta

from backend import app


class BackendAppTests(unittest.TestCase):
    def setUp(self) -> None:
        self.original_get_connection = app.get_connection
        self.connection = sqlite3.connect(":memory:")
        self.connection.row_factory = sqlite3.Row
        app.get_connection = lambda: self.connection
        app.ensure_database()

    def tearDown(self) -> None:
        self.connection.close()
        app.get_connection = self.original_get_connection

    def test_create_item_derives_low_stock_and_expiry(self) -> None:
        soon = (date.today() + timedelta(days=1)).isoformat()
        item = app.create_item(
            {
                "name": "Greek Yogurt",
                "category": "Dairy",
                "storage_zone": "Fridge",
                "quantity": 1,
                "unit": "tub",
                "minimum_quantity": 2,
                "best_before": soon,
                "notes": "Breakfast backup",
            }
        )

        self.assertEqual(item["name"], "Greek Yogurt")
        self.assertTrue(item["isLowStock"])
        self.assertEqual(item["expiryState"], "expiring")

    def test_fetch_items_filters_by_status(self) -> None:
        far_future = (date.today() + timedelta(days=30)).isoformat()
        already_expired = (date.today() - timedelta(days=2)).isoformat()
        app.create_item(
            {
                "name": "Pasta",
                "category": "Pantry",
                "storage_zone": "Shelf",
                "quantity": 6,
                "unit": "packs",
                "minimum_quantity": 2,
                "best_before": far_future,
            }
        )
        app.create_item(
            {
                "name": "Spinach",
                "category": "Produce",
                "storage_zone": "Fridge",
                "quantity": 1,
                "unit": "bag",
                "minimum_quantity": 1,
                "best_before": already_expired,
            }
        )

        expired_items = app.fetch_items({"status": "expired"})
        self.assertEqual(len(expired_items), 1)
        self.assertEqual(expired_items[0]["name"], "Spinach")

    def test_update_item_changes_existing_record(self) -> None:
        created = app.create_item(
            {
                "name": "Tomato Soup",
                "category": "Prepared",
                "storage_zone": "Cupboard",
                "quantity": 2,
                "unit": "cans",
                "minimum_quantity": 1,
            }
        )

        updated = app.update_item(created["id"], {"quantity": 5, "notes": "Restocked this morning"})

        assert updated is not None
        self.assertEqual(updated["quantity"], 5.0)
        self.assertEqual(updated["notes"], "Restocked this morning")


if __name__ == "__main__":
    unittest.main()
