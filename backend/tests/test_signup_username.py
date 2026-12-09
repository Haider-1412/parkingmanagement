import os
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.main import UsernameInput, authenticated_profile, update_account_username
from app.models import Profile


class TestSignupUsername(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.account_id = uuid4()
        self.enterContext(patch.dict(os.environ, {
            "SUPABASE_URL": "https://auth.example.test",
            "SUPABASE_PUBLISHABLE_KEY": "test-key",
        }))

    def provision(self, username, stored_username):
        self.db.get.side_effect = [None, Profile(id=self.account_id, role="driver", username=stored_username)]
        response = httpx.Response(200, json={"id": str(self.account_id), "user_metadata": {"username": username}})
        with patch("app.main.httpx.get", return_value=response):
            return authenticated_profile(self.db, SimpleNamespace(credentials="test-token"))

    def test_valid_signup_name_is_written_to_profile(self):
        self.db.scalar.return_value = self.account_id
        self.assertEqual(self.provision("New_Driver", "New_Driver").username, "New_Driver")
        self.assertEqual(self.db.scalar.call_args.args[0].compile().params["username"], "New_Driver")
        self.db.execute.assert_not_called()

    def test_username_requires_at_least_one_letter(self):
        for username in ("123456", "___", "123_456"):
            with self.subTest(username=username), self.assertRaisesRegex(ValidationError, "at least one letter"):
                UsernameInput(username=username)
        self.assertEqual(UsernameInput(username="123_Ab").username, "123_Ab")

    def test_invalid_signup_name_is_not_saved_from_metadata(self):
        self.db.scalar.return_value = self.account_id
        self.assertIsNone(self.provision("123456", None).username)
        self.assertIsNone(self.db.scalar.call_args.args[0].compile().params["username"])

    def test_username_collision_still_provisions_account(self):
        self.db.scalar.return_value = None
        self.assertIsNone(self.provision("Taken", None).username)
        fallback = self.db.execute.call_args.args[0]
        self.assertNotIn("username", fallback.compile().params)
        self.assertIn("ON CONFLICT (id) DO NOTHING", str(fallback))

    def test_duplicate_replacement_uses_friendly_conflict(self):
        original = SimpleNamespace(diag=SimpleNamespace(constraint_name="uq_profiles_username_lower"))
        self.db.commit.side_effect = IntegrityError(None, None, original)
        with self.assertRaises(HTTPException) as failure:
            update_account_username(UsernameInput(username="Taken"), SimpleNamespace(username=None), self.db)
        self.assertEqual(failure.exception.status_code, 409)
        self.db.rollback.assert_called_once()
