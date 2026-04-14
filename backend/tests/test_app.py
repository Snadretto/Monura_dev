from __future__ import annotations

import base64
import json
import sqlite3
import unittest
from datetime import date, timedelta

from backend import app


class BackendAppTests(unittest.TestCase):
    def setUp(self) -> None:
        self.original_get_connection = app.get_connection
        self.original_keycloak_url = app.KEYCLOAK_URL
        self.original_keycloak_internal_url = app.KEYCLOAK_INTERNAL_URL
        self.original_keycloak_realm = app.KEYCLOAK_REALM
        self.original_keycloak_client_id = app.KEYCLOAK_CLIENT_ID
        self.original_keycloak_redirect_uri = app.KEYCLOAK_REDIRECT_URI
        self.connection = sqlite3.connect(":memory:")
        self.connection.row_factory = sqlite3.Row
        app.get_connection = lambda: self.connection
        app.ensure_database()

    def create_zone(self, name: str, **overrides: str) -> dict[str, str]:
        payload = {
            "name": name,
            "floor": overrides.get("floor", ""),
            "room": overrides.get("room", ""),
            "details": overrides.get("details", ""),
        }
        return app.create_zone(payload)

    def tearDown(self) -> None:
        self.connection.close()
        app.get_connection = self.original_get_connection
        app.KEYCLOAK_URL = self.original_keycloak_url
        app.KEYCLOAK_INTERNAL_URL = self.original_keycloak_internal_url
        app.KEYCLOAK_REALM = self.original_keycloak_realm
        app.KEYCLOAK_CLIENT_ID = self.original_keycloak_client_id
        app.KEYCLOAK_REDIRECT_URI = self.original_keycloak_redirect_uri

    def test_create_item_derives_low_stock_and_expiry(self) -> None:
        soon = (date.today() + timedelta(days=1)).isoformat()
        self.create_zone("Fridge", floor="Ground", room="Kitchen")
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
        self.create_zone("Shelf", floor="Ground", room="Pantry")
        self.create_zone("Fridge", floor="Ground", room="Kitchen")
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
        self.create_zone("Cupboard", floor="Ground", room="Kitchen")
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

    def test_create_item_requires_existing_zone(self) -> None:
        with self.assertRaises(app.ValidationError) as context:
            app.create_item(
                {
                    "name": "Olive Oil",
                    "category": "Pantry",
                    "storage_zone": "New Shelf",
                    "quantity": 1,
                    "unit": "bottle",
                    "minimum_quantity": 1,
                }
            )

        self.assertEqual(context.exception.message, "storage_zone must match an existing zone.")

    def test_update_zone_renames_assigned_items(self) -> None:
        zone = self.create_zone("Fridge", floor="Ground", room="Kitchen", details="Left side")
        item = app.create_item(
            {
                "name": "Milk",
                "category": "Dairy",
                "storage_zone": "Fridge",
                "quantity": 2,
                "unit": "bottles",
                "minimum_quantity": 1,
            }
        )

        updated_zone = app.update_zone(zone["id"], {"name": "Main Fridge", "details": "Center shelf"})
        assert updated_zone is not None
        updated_item = app.get_item(item["id"])

        assert updated_item is not None
        self.assertEqual(updated_zone["name"], "Main Fridge")
        self.assertEqual(updated_zone["details"], "Center shelf")
        self.assertEqual(updated_item["storageZone"], "Main Fridge")

    def test_delete_zone_rejects_when_items_are_assigned(self) -> None:
        zone = self.create_zone("Dry Shelf", floor="Ground", room="Pantry")
        app.create_item(
            {
                "name": "Rice",
                "category": "Pantry",
                "storage_zone": "Dry Shelf",
                "quantity": 3,
                "unit": "bags",
                "minimum_quantity": 1,
            }
        )

        with self.assertRaises(app.ValidationError) as context:
            app.delete_zone(zone["id"])

        self.assertEqual(context.exception.message, "Zone cannot be deleted while pantry items are assigned to it.")

    def test_build_auth_config_generates_local_keycloak_login_url(self) -> None:
        app.KEYCLOAK_URL = "http://localhost:8080"
        app.KEYCLOAK_INTERNAL_URL = "http://keycloak:8080"
        app.KEYCLOAK_REALM = "monura"
        app.KEYCLOAK_CLIENT_ID = "monura-web"
        app.KEYCLOAK_REDIRECT_URI = "http://localhost:8000/auth/callback"

        config = app.build_auth_config()

        self.assertTrue(config["enabled"])
        self.assertFalse(config["authenticated"])
        self.assertEqual(config["realmUrl"], "http://localhost:8080/realms/monura")
        self.assertEqual(config["loginUrl"], "/auth/login")
        self.assertEqual(config["logoutUrl"], "/auth/logout")
        self.assertEqual(config["redirectUri"], "http://localhost:8000/auth/callback")

    def test_build_authorization_url_includes_state_and_pkce(self) -> None:
        app.KEYCLOAK_URL = "http://localhost:8080"
        app.KEYCLOAK_REALM = "monura"
        app.KEYCLOAK_CLIENT_ID = "monura-web"
        app.KEYCLOAK_REDIRECT_URI = "http://localhost:8000/auth/callback"

        code_verifier = "verifier-value"
        code_challenge = app.build_code_challenge(code_verifier)
        authorization_url = app.build_authorization_url("state-123", code_challenge)

        self.assertIn("state=state-123", authorization_url)
        self.assertIn("code_challenge=", authorization_url)
        self.assertIn("code_challenge_method=S256", authorization_url)
        self.assertIn("redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Fauth%2Fcallback", authorization_url)

    def test_build_logout_url_points_to_keycloak_end_session(self) -> None:
        app.KEYCLOAK_URL = "http://localhost:8080"
        app.KEYCLOAK_REALM = "monura"
        app.KEYCLOAK_CLIENT_ID = "monura-web"
        app.KEYCLOAK_REDIRECT_URI = "http://localhost:8000/auth/callback"

        logout_url = app.build_logout_url("id-token-value")

        self.assertIn("/protocol/openid-connect/logout?", logout_url)
        self.assertIn("client_id=monura-web", logout_url)
        self.assertIn("id_token_hint=id-token-value", logout_url)
        self.assertIn("post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Flogin", logout_url)

    def test_sanitize_next_path_rejects_external_redirects(self) -> None:
        self.assertEqual(app.sanitize_next_path("/alerts"), "/alerts")
        self.assertEqual(app.sanitize_next_path("//evil.example"), "/")
        self.assertEqual(app.sanitize_next_path("https://evil.example"), "/")
        self.assertEqual(app.sanitize_next_path("/auth/logout"), "/")

    def test_build_user_profile_reads_claims_from_id_token(self) -> None:
        header = base64.urlsafe_b64encode(json.dumps({"alg": "none"}).encode("utf-8")).decode("ascii").rstrip("=")
        payload = base64.urlsafe_b64encode(
            json.dumps(
                {
                    "preferred_username": "chef",
                    "name": "Monura Chef",
                    "email": "chef@monura.local",
                }
            ).encode("utf-8")
        ).decode("ascii").rstrip("=")
        token = f"{header}.{payload}.signature"

        profile = app.build_user_profile({"id_token": token})

        self.assertEqual(profile["username"], "chef")
        self.assertEqual(profile["displayName"], "Monura Chef")
        self.assertEqual(profile["email"], "chef@monura.local")


if __name__ == "__main__":
    unittest.main()
