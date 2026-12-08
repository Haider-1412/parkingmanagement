"""Guarded facility removal must preserve history and enforce ownership."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app, authenticated_profile
from app.models import Facility


class TestFacilityRemoval(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.owner = SimpleNamespace(id=uuid4(), role="facility_manager")
        self.facility = Facility(id=uuid4(), owner_id=self.owner.id, name="Saddar Parking")
        self.url = f"/api/facility-manager/facilities/{self.facility.id}"
        original = app.dependency_overrides.copy()
        def restore():
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original)
        self.addCleanup(restore)
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[authenticated_profile] = lambda: self.owner
        self.client = self.enterContext(TestClient(app))

    def remove(self, name="Saddar Parking"):
        return self.client.request("DELETE", self.url, json={"confirmation_name": name})

    def assert_preserved(self):
        self.db.delete.assert_not_called()
        self.db.execute.assert_not_called()
        self.db.commit.assert_not_called()

    def test_empty_facility_removed_after_exact_confirmation(self):
        self.db.scalar.side_effect = [self.facility, None]
        self.db.scalars.return_value = []
        self.assertEqual(self.remove().status_code, 204)
        self.db.delete.assert_called_once_with(self.facility)
        self.db.commit.assert_called_once()

    def test_history_prevents_removal(self):
        self.db.scalar.side_effect = [self.facility, uuid4()]
        self.db.scalars.return_value = []
        response = self.remove()
        self.assertEqual(response.status_code, 409)
        self.assertIn("booking history", response.json()["detail"])
        self.assert_preserved()

    def test_wrong_confirmation_does_not_touch_slots(self):
        self.db.scalar.return_value = self.facility
        self.assertEqual(self.remove("Saddar").status_code, 422)
        self.db.scalars.assert_not_called()
        self.assert_preserved()

    def test_unowned_or_missing_facility_is_not_removed(self):
        self.db.scalar.return_value = None
        self.assertEqual(self.remove().status_code, 404)
        self.db.scalars.assert_not_called()
        self.assert_preserved()

    def test_driver_cannot_remove_facility(self):
        self.owner.role = "driver"
        self.assertEqual(self.remove().status_code, 403)
        self.db.scalar.assert_not_called()
        self.assert_preserved()

    def test_missing_confirmation_is_rejected(self):
        self.assertEqual(self.client.request("DELETE", self.url).status_code, 422)
        self.assert_preserved()
