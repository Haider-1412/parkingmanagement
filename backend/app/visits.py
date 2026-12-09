from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import func, or_, select

from .booking import (
    PKT, BookingWindow, booking_details, booking_query, check_in_deadline,
    expired_confirmations, unavailable_slots, within_hours,
)
from .models import Facility, MaintenanceWindow, Reservation, Slot, Vehicle
from .staff import assigned_facilities, require_assignment

VisitAction = Literal["cancel", "no-show", "check-in", "check-out", "record-payment"]


class RescheduleInput(BookingWindow):
    slot_id: UUID


class ScanCheckInInput(BaseModel):
    facility_id: UUID
    reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=12,
                                               pattern=r"^[A-Za-z0-9-]+$")]


def scan_check_in(db, operator_id, payload):
    require_assignment(db, operator_id, payload.facility_id, lock=True)
    match = db.execute(select(Reservation.id, Slot.facility_id).join(Slot).where(
        Reservation.reference == payload.reference.upper(),
    )).one_or_none()
    if match is None:
        raise HTTPException(404, "Booking not found. Check the QR code or booking reference")
    booking_id, facility_id = match
    if facility_id != payload.facility_id:
        raise HTTPException(409, "Wrong facility. Ask the driver to check the facility on their reservation")
    return visit_action(db, booking_id, "check-in")


def operator_bookings(db, operator_id, facility_id=None, day=None, status=None, reference=None, search=None, active=False):
    query = booking_query().where(Facility.id.in_(assigned_facilities(operator_id)))
    if facility_id:
        query = query.where(Facility.id == facility_id)
    if day:
        start = datetime.combine(day, time.min, PKT)
        query = query.where(Reservation.starts_at < start + timedelta(days=1), Reservation.ends_at > start)
    expired = expired_confirmations(datetime.now(timezone.utc))
    if active:
        awaiting_payment = (Reservation.status == "completed") & Reservation.paid_at.is_(None)
        query = query.where(or_(Reservation.status.in_(("confirmed", "checked_in")), awaiting_payment), ~expired)
    elif status == "no_show":
        query = query.where(or_(Reservation.status == status, expired))
    elif status == "confirmed":
        query = query.where(Reservation.status == status, ~expired)
    elif status:
        query = query.where(Reservation.status == status)
    if reference:
        query = query.where(Reservation.reference == reference.strip().upper())
    if search and (term := search.strip().upper()):
        query = query.where(or_(
            Reservation.reference.contains(term, autoescape=True),
            Vehicle.plate.contains(term, autoescape=True),
        ))
    return [
        {**booking_details(booking, facility, vehicle), "facility_id": facility.id, "slot_id": booking.slot_id}
        for booking, facility, vehicle in db.execute(query.order_by(Reservation.starts_at.desc(), Reservation.id))
    ]


def operator_dashboard(db, operator_id, facility_id=None):
    now = datetime.now(PKT)
    today = datetime.combine(now.date(), time.min, PKT)
    tomorrow = today + timedelta(days=1)
    waiting_today = (
        (Reservation.status == "confirmed") & ~expired_confirmations(now)
        & (Reservation.starts_at < tomorrow)
    )
    checked_in = Reservation.status == "checked_in"
    paid_today = (Reservation.paid_at >= today) & (Reservation.paid_at <= now)
    query = select(
        func.count().filter(waiting_today),
        func.count().filter(checked_in),
        func.coalesce(func.sum(Reservation.charge).filter(paid_today), 0),
    ).select_from(Reservation).join(Slot).where(
        Slot.facility_id.in_(assigned_facilities(operator_id)),
        or_(waiting_today, checked_in, paid_today),
    )
    if facility_id:
        query = query.where(Slot.facility_id == facility_id)
    waiting, occupied, sales_total = db.execute(query).one()
    return {"as_of": now, "waiting": waiting, "occupied": occupied, "sales_total": str(sales_total)}


def facility_sales_today(db, manager_id, facility_id=None):
    now = datetime.now(PKT)
    start = datetime.combine(now.date(), time.min, PKT)
    query = booking_query().where(
        Facility.owner_id == manager_id, Reservation.paid_at >= start,
        Reservation.paid_at <= now, Reservation.charge.is_not(None),
    )
    if facility_id:
        query = query.where(Facility.id == facility_id)
    sales = [
        {
            "id": booking.id, "reference": booking.reference, "facility": facility.name,
            "plate": vehicle.plate, "paid_at": booking.paid_at, "amount": str(booking.charge),
        }
        for booking, facility, vehicle in db.execute(query.order_by(Reservation.paid_at.desc(), Reservation.id))
    ]
    return {"as_of": now, "sales": sales}


def lock_booking(db, booking_id, next_slot_id=None):
    booking = db.get(Reservation, booking_id)
    if booking is None:
        raise HTTPException(404, "Booking not found")
    original_slot_id = booking.slot_id
    ids = {original_slot_id}
    if next_slot_id:
        ids.add(next_slot_id)
    slots = {slot.id: slot for slot in db.scalars(
        select(Slot).where(Slot.id.in_(ids)).order_by(Slot.id).with_for_update(),
    )}
    db.refresh(booking)
    if booking.slot_id != original_slot_id:
        raise HTTPException(409, "This booking changed. Refresh and try again")
    return booking, slots


def visit_action(db, booking_id, action: VisitAction, now=None):
    booking, slots = lock_booking(db, booking_id)
    slot = slots[booking.slot_id]
    facility = db.get(Facility, slot.facility_id)
    now = now or datetime.now(timezone.utc)
    deadline = check_in_deadline(booking.starts_at, booking.ends_at)
    if booking.status == "confirmed" and now >= deadline and action != "no-show":
        raise HTTPException(409, "The check-in deadline passed. This booking is a no-show")

    if action == "cancel" and booking.status == "confirmed":
        booking.status = "cancelled"
    elif action == "no-show" and booking.status == "confirmed":
        if now < deadline:
            raise HTTPException(409, "It is too early to mark this booking as a no-show")
        booking.status = "no_show"
    elif action == "check-in" and booking.status == "confirmed":
        if now < booking.starts_at:
            arrival = booking.starts_at.astimezone(PKT).strftime("%d %b %Y at %H:%M")
            raise HTTPException(409, f"Too early to check in. Check-in opens on {arrival} PKT")
        if slot.grid_row is None or db.scalar(select(Reservation.id).where(
            Reservation.slot_id == slot.id, Reservation.status == "checked_in",
        ).limit(1)):
            raise HTTPException(409, "This space is unavailable or still occupied")
        if db.scalar(select(MaintenanceWindow.id).where(
            MaintenanceWindow.slot_id == slot.id,
            MaintenanceWindow.starts_at <= now,
            MaintenanceWindow.ends_at > now,
        ).limit(1)):
            raise HTTPException(409, "This space is closed for maintenance")
        booking.status = "checked_in"
        booking.checked_in_at = now
        booking.visit_rate = facility.hourly_rate
    elif action == "check-in":
        messages = {
            "checked_in": "This booking is already checked in",
            "completed": "This booking has already been completed",
            "cancelled": "This booking was cancelled",
            "no_show": "The check-in deadline passed. This booking is a no-show",
        }
        raise HTTPException(409, messages.get(booking.status, "This booking is unavailable for check-in"))
    elif action == "check-out" and booking.status == "checked_in":
        elapsed = Decimal(str((now - booking.checked_in_at).total_seconds()))
        if elapsed < 0:
            raise HTTPException(409, "Departure cannot precede check-in")
        booking.status = "completed"
        booking.checked_out_at = now
        booking.charge = (elapsed * booking.visit_rate / 3600).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    elif action == "record-payment" and booking.status == "completed":
        if booking.paid_at is None:
            booking.paid_at = now
    else:
        raise HTTPException(409, "That action is unavailable for this booking status")

    db.commit()
    return booking_details(booking, facility, db.get(Vehicle, booking.vehicle_id))


def reschedule(db, booking_id, payload):
    booking, slots = lock_booking(db, booking_id, payload.slot_id)
    original = slots[booking.slot_id]
    destination = slots.get(payload.slot_id)
    if destination is None or destination.facility_id != original.facility_id or destination.grid_row is None:
        raise HTTPException(404, "Choose an active space at the same facility")
    now = datetime.now(timezone.utc)
    if booking.status != "confirmed" or now >= check_in_deadline(booking.starts_at, booking.ends_at):
        raise HTTPException(409, "Only unused confirmed bookings can be rescheduled")
    if payload.starts_at <= now:
        raise HTTPException(422, "Choose a new arrival time in the future")
    facility = db.get(Facility, original.facility_id)
    if not within_hours(facility, payload) or unavailable_slots(db, [destination.id], payload, booking.id):
        raise HTTPException(409, "The new space or time is unavailable")
    booking.slot_id = destination.id
    booking.spot_label = destination.label
    booking.starts_at = payload.starts_at
    booking.ends_at = payload.ends_at
    db.commit()
    return booking_details(booking, facility, db.get(Vehicle, booking.vehicle_id))


def report_for(db, facility_id, first: date, last: date):
    if last < first:
        raise HTTPException(422, "End date must be on or after start date")
    days = (last - first).days + 1
    if days > 366:
        raise HTTPException(422, "Choose a report range of 366 days or fewer")
    try:
        previous_first = first - timedelta(days=days)
        end_day = last + timedelta(days=1)
    except OverflowError:
        raise HTTPException(422, "Choose dates with a valid preceding comparison period")
    now = datetime.now(timezone.utc)
    records = list(db.scalars(select(Reservation).join(Slot).where(Slot.facility_id == facility_id)))
    current = summarize_period(records, first, end_day, now)
    previous = summarize_period(records, previous_first, first, now)
    return {
        **current, "occupied_now": sum(booking.status == "checked_in" for booking in records),
        "as_of": now, "previous_period": previous,
    }


def summarize_period(records, first, end_day, now):
    start = datetime.combine(first, time.min, PKT)
    end = datetime.combine(end_day, time.min, PKT)
    booked = completed = 0
    occupied_seconds = 0.0
    revenue = Decimal("0.00")
    visits_by_day = Counter()
    revenue_by_day = Counter()
    for booking in records:
        booked += int(start <= booking.starts_at < end)
        if booking.checked_in_at:
            left = max(start, booking.checked_in_at)
            right = min(end, booking.checked_out_at or now)
            occupied_seconds += max(0, (right - left).total_seconds())
        if booking.checked_out_at and start <= booking.checked_out_at < end:
            completed += 1
            visits_by_day[booking.checked_out_at.astimezone(PKT).date()] += 1
        if booking.paid_at and start <= booking.paid_at < end:
            revenue += booking.charge
            revenue_by_day[booking.paid_at.astimezone(PKT).date()] += booking.charge
    days = [first + timedelta(days=offset) for offset in range((end_day - first).days)]
    return {
        "first": first, "last": end_day - timedelta(days=1),
        "reservations": booked, "completed_sessions": completed,
        "occupied_hours": round(occupied_seconds / 3600, 2), "collected_revenue": str(revenue),
        "visits_by_day": [{"date": day, "count": visits_by_day[day]} for day in days],
        "revenue_by_day": [{"date": day, "amount": str(revenue_by_day.get(day, Decimal("0.00")))} for day in days],
    }
