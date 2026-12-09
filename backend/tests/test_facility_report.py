"""Report periods, PKT boundaries, and collected-payment regression coverage."""
import unittest
from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from fastapi import HTTPException
from app.visits import report_for


def booking(**overrides):
    values = dict(starts_at=datetime(2026, 12, 6, 19, tzinfo=timezone.utc),
                  status="completed", checked_in_at=None, checked_out_at=None,
                  paid_at=None, charge=Decimal("0.00"))
    return SimpleNamespace(**(values | overrides))


class TestFacilityReport(unittest.TestCase):
    def report(self, records, first=date(2026, 12, 7), last=date(2026, 12, 8)):
        db = Mock()
        db.scalars.return_value = records
        return report_for(db, uuid4(), first, last)

    def test_payment_and_checkout_use_distinct_pkt_days_and_exact_decimals(self):
        result = self.report([
            booking(checked_in_at=datetime(2026, 12, 6, 18, tzinfo=timezone.utc),
                    checked_out_at=datetime(2026, 12, 6, 20, tzinfo=timezone.utc),
                    paid_at=datetime(2026, 12, 7, 19, tzinfo=timezone.utc), charge=Decimal("100.10")),
            booking(paid_at=datetime(2026, 12, 7, 20, tzinfo=timezone.utc), charge=Decimal("0.20")),
            booking(checked_out_at=datetime(2026, 12, 8, 19, tzinfo=timezone.utc),
                    paid_at=datetime(2026, 12, 8, 19, tzinfo=timezone.utc), charge=Decimal("999.00")),
        ])
        self.assertEqual(result["completed_sessions"], 1)
        self.assertEqual([day["count"] for day in result["visits_by_day"]], [1, 0])
        self.assertEqual([day["amount"] for day in result["revenue_by_day"]], ["0.00", "100.30"])
        self.assertEqual(result["collected_revenue"], "100.30")
        self.assertEqual(result["occupied_hours"], 1)
        self.assertEqual(result["previous_period"]["occupied_hours"], 1)

    def test_previous_period_is_adjacent_equal_length_and_keeps_live_separate(self):
        result = self.report([
            booking(starts_at=datetime(2026, 12, 4, 19, tzinfo=timezone.utc),
                    checked_out_at=datetime(2026, 12, 6, 18, 59, tzinfo=timezone.utc),
                    paid_at=datetime(2026, 12, 4, 19, tzinfo=timezone.utc), charge=Decimal("50.00")),
            booking(status="checked_in"),
        ])
        previous = result["previous_period"]
        self.assertEqual((previous["first"], previous["last"]), (date(2026, 12, 5), date(2026, 12, 6)))
        self.assertEqual(previous["reservations"], 1)
        self.assertEqual(previous["completed_sessions"], 1)
        self.assertEqual(previous["collected_revenue"], "50.00")
        self.assertEqual(result["reservations"], 1)
        self.assertEqual(result["collected_revenue"], "0.00")
        self.assertEqual(result["occupied_now"], 1)
        self.assertNotIn("occupied_now", previous)

    def test_empty_single_day_report_and_year_boundary(self):
        result = self.report([], date(2026, 1, 1), date(2026, 1, 1))
        self.assertEqual(result["visits_by_day"], [{"date": date(2026, 1, 1), "count": 0}])
        self.assertEqual(result["previous_period"]["first"], date(2025, 12, 31))
        self.assertEqual(result["revenue_by_day"][0]["amount"], "0.00")

    def test_invalid_or_unrepresentable_dates_return_validation_error(self):
        for first, last in [(date(2026, 12, 8), date(2026, 12, 7)), (date.min, date.min), (date.max, date.max)]:
            with self.assertRaises(HTTPException) as caught:
                self.report([], first, last)
            self.assertEqual(caught.exception.status_code, 422)

    def test_full_leap_year_is_allowed_but_larger_reports_are_rejected(self):
        first = date(2024, 1, 1)
        self.assertEqual(len(self.report([], first, date(2024, 12, 31))["visits_by_day"]), 366)
        db = Mock()
        with self.assertRaises(HTTPException) as caught:
            report_for(db, uuid4(), first, date(2025, 1, 1))
        self.assertEqual(caught.exception.status_code, 422)
        self.assertIn("366 days or fewer", caught.exception.detail)
        db.scalars.assert_not_called()
