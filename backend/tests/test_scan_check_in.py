from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from fastapi import HTTPException

from app.main import scan_booking
from app.models import Facility, Reservation, Slot, Vehicle
from app.visits import ScanCheckInInput


class TestScanCheckIn(TestCase):
    def setUp(self):
        self.db = Mock()
        self.operator = SimpleNamespace(id=uuid4(), role="operator")
        self.facility = Facility(id=uuid4(), name="Central", hourly_rate=Decimal("120.00"))
        self.slot = Slot(id=uuid4(), facility_id=self.facility.id, label="A01", grid_row=0, grid_column=0)
        self.vehicle = Vehicle(id=uuid4(), plate="TEST-001")
        self.now = datetime.now(timezone.utc)
        self.booking = Reservation(
            id=uuid4(), reference="012345ABCDEF", slot_id=self.slot.id, spot_label=self.slot.label,
            vehicle_id=self.vehicle.id, starts_at=self.now - timedelta(minutes=1),
            ends_at=self.now + timedelta(hours=1), status="confirmed",
        )
        self.payload = ScanCheckInInput(facility_id=self.facility.id, reference=" 012345abcdef ")
        self.db.execute.return_value.one_or_none.return_value = (self.booking.id, self.facility.id)
        self.db.scalars.return_value = [self.slot]
        records = {Reservation: self.booking, Facility: self.facility, Vehicle: self.vehicle}
        self.db.get.side_effect = lambda model, record_id: records[model]

    def test_valid_scan_checks_in_and_repeat_scan_keeps_original_arrival(self):
        self.db.scalar.side_effect = [object(), None, None, object()]
        result = scan_booking(self.payload, self.operator, self.db)

        self.assertEqual(result["status"], "checked_in")
        self.assertEqual(result["reference"], self.booking.reference)
        self.assertEqual(result["spot"], "A01")
        self.assertEqual(result["visit_rate"], self.facility.hourly_rate)
        self.assert_scan_error(409, "already checked in", committed=True)
        self.assertEqual(self.booking.checked_in_at, result["checked_in_at"])

    def test_wrong_facility_preserves_booking(self):
        self.db.execute.return_value.one_or_none.return_value = (self.booking.id, uuid4())
        self.assert_scan_error(409, "Wrong facility")
        self.db.get.assert_not_called()

    def test_unknown_reference_returns_friendly_error(self):
        self.db.execute.return_value.one_or_none.return_value = None
        self.assert_scan_error(404, "Booking not found")

    def test_non_operator_and_unassigned_facility_cannot_look_up_booking(self):
        self.operator.role = "driver"
        self.assert_scan_error(403, "requires a different role")
        self.operator.role = "operator"
        self.db.scalar.return_value = None
        self.assert_scan_error(404, "Facility not found")
        self.db.execute.assert_not_called()

    def test_invalid_arrival_and_terminal_statuses_preserve_booking(self):
        start = self.booking.starts_at
        cases = (
            ("confirmed", self.now + timedelta(minutes=5), "Too early to check in"),
            ("confirmed", self.now - timedelta(minutes=16), "deadline passed"),
            ("cancelled", start, "was cancelled"),
            ("completed", start, "already been completed"),
            ("no_show", start, "deadline passed"),
        )
        for status, starts_at, message in cases:
            with self.subTest(status=status, message=message):
                self.booking.status = status
                self.booking.starts_at = starts_at
                self.assert_scan_error(409, message)
                self.assertEqual(self.booking.status, status)
                self.assertIsNone(self.booking.checked_in_at)

    def test_occupied_and_maintenance_spaces_block_scan(self):
        for checks, message in (([uuid4()], "still occupied"), ([None, uuid4()], "closed for maintenance")):
            with self.subTest(message=message):
                self.db.scalar.side_effect = [object(), *checks]
                self.assert_scan_error(409, message)
                self.assertEqual(self.booking.status, "confirmed")

    def assert_scan_error(self, status, message, *, committed=False):
        with self.assertRaises(HTTPException) as error:
            scan_booking(self.payload, self.operator, self.db)
        self.assertEqual(error.exception.status_code, status)
        self.assertIn(message, error.exception.detail)
        if committed:
            self.db.commit.assert_called_once()
        else:
            self.db.commit.assert_not_called()
