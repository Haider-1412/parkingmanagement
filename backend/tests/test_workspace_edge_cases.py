import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import create_engine, insert, select, update
from sqlalchemy.orm import Session

from app.booking import get_driver_bookings
from app.facility_inputs import LayoutInput, MaintenanceInput
from app.main import add_maintenance, layout_revision, list_driver_bookings, save_layout
from app.models import Reservation
from app.staff import OperatorInput, add_facility_operator


class TestWorkspaceEdgeCases(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.facility = SimpleNamespace(id=uuid4(), building_cells=[])
        self.manager = SimpleNamespace(id=uuid4(), role="facility_manager")
        self.slot = SimpleNamespace(id=uuid4(), label="P1", grid_row=0, grid_column=0)

    def test_driver_bookings_return_current_records(self):
        driver = SimpleNamespace(id=uuid4(), role="driver")
        bookings = [{"status": "completed", "payment": "completed"}]
        with patch("app.main.get_driver_bookings", return_value=bookings) as load:
            self.assertEqual(list_driver_bookings(driver, self.db), {"bookings": bookings})
        load.assert_called_once_with(self.db, driver.id)

    def test_driver_order_uses_creation_time_even_after_rescheduling(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        driver_id = uuid4()
        created = datetime(2026, 12, 1)
        arrival = datetime(2026, 12, 10)
        table = Reservation.__table__
        with engine.begin() as connection:
            connection.exec_driver_sql("ATTACH DATABASE ':memory:' AS parking")
            table.create(connection)
            records = [
                ("older", created, arrival + timedelta(days=5)),
                ("newer", created + timedelta(minutes=1), arrival),
                ("legacy", None, arrival + timedelta(days=10)),
            ]
            connection.execute(insert(table), [
                dict(reference=reference, driver_id=driver_id, vehicle_id=uuid4(), slot_id=uuid4(),
                     spot_label="A1", status="confirmed", created_at=timestamp, starts_at=start,
                     ends_at=start + timedelta(hours=1))
                for reference, timestamp, start in records
            ])
            with Session(connection) as session, patch("app.booking.booking_query", return_value=select(Reservation)):
                with patch("app.booking.booking_details", side_effect=lambda booking: booking.reference):
                    self.assertEqual(get_driver_bookings(session, driver_id), ["newer", "older", "legacy"])
                    session.execute(update(Reservation).where(Reservation.reference == "newer").values(
                        starts_at=arrival + timedelta(days=20), ends_at=arrival + timedelta(days=20, hours=1),
                    ))
                    self.assertEqual(get_driver_bookings(session, driver_id), ["newer", "older", "legacy"])

    def test_stale_layout_cannot_remove_newly_added_spot(self):
        payload = LayoutInput(layout_revision=layout_revision([], []), spots=[], buildings=[])
        self.db.scalar.return_value = self.facility
        self.db.scalars.return_value = [self.slot]

        with self.assertRaises(HTTPException) as caught:
            save_layout(self.facility.id, payload, self.manager, self.db)

        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "layout_changed")
        self.db.delete.assert_not_called()
        self.db.commit.assert_not_called()

    def test_current_layout_can_remove_spot_without_booking_history(self):
        payload = LayoutInput(layout_revision=layout_revision([self.slot], []), spots=[], buildings=[])
        self.db.scalar.return_value = self.facility
        self.db.scalars.return_value = [self.slot]
        self.db.execute.return_value.all.return_value = []

        with patch("app.main.facility_layout"):
            save_layout(self.facility.id, payload, self.manager, self.db)

        self.db.delete.assert_called_once_with(self.slot)
        self.db.commit.assert_called_once()

    def test_duplicate_operator_assignment_returns_conflict(self):
        operator = SimpleNamespace(id=uuid4(), operator_owner=str(self.manager.id))
        self.db.get.return_value = SimpleNamespace(role="operator")
        self.db.scalar.return_value = None

        with patch("app.staff.find_auth_account", return_value=operator), self.assertRaises(HTTPException) as caught:
            add_facility_operator(self.db, self.facility.id, self.manager.id,
                                  OperatorInput(email="operator@example.test"))

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("already assigned", caught.exception.detail)
        self.db.commit.assert_not_called()

    def test_duplicate_closure_returns_conflict(self):
        self.db.scalar.side_effect = [self.facility, self.slot, uuid4()]
        closure = MaintenanceInput(starts_at="2027-01-01T09:00:00+05:00", ends_at="2027-01-01T10:00:00+05:00")

        with self.assertRaises(HTTPException) as caught:
            add_maintenance(self.facility.id, self.slot.id, closure, self.manager, self.db)

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("already has a closure", caught.exception.detail)
        self.db.add.assert_not_called()
        self.db.commit.assert_not_called()
