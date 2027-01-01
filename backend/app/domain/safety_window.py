from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Literal

VenueSetting = Literal["indoor", "outdoor"]
FoodCategory = Literal["cooked_perishable", "low_risk"]

PROTOTYPE_POLICY = "prototype-temperature-time-estimate-v1"


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)


def calculate_safe_window(
    *,
    food_cooked_at: str,
    venue_setting: VenueSetting,
    food_category: FoodCategory,
    calculated_at: str,
    weather: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cooked_at = _parse_time(food_cooked_at)
    if cooked_at is None:
        raise ValueError("Enter a valid food cooked time.")

    now = _parse_time(calculated_at)
    if now is None:
        raise ValueError("The estimate time must be a valid ISO-8601 timestamp.")
    if cooked_at > now:
        raise ValueError("Food cooked time cannot be in the future.")

    if venue_setting == "indoor":
        temperature = 23.0
        temperature_source = "prototype indoor assumption"
    else:
        if not weather or weather.get("available") is not True:
            raise ValueError("Live outdoor temperature is unavailable. No estimate was made.")
        raw_temperature = weather.get("temperature_c")
        if not isinstance(raw_temperature, (int, float)):
            raise ValueError("Live outdoor temperature is unavailable. No estimate was made.")
        temperature = float(raw_temperature)
        temperature_source = str(weather.get("source") or "live weather")

    if food_category == "low_risk":
        max_window_minutes = 6 * 60
    elif temperature >= 32:
        max_window_minutes = 60
    elif temperature >= 25:
        max_window_minutes = 2 * 60
    else:
        max_window_minutes = 4 * 60

    deadline = cooked_at + timedelta(minutes=max_window_minutes)
    remaining_seconds = int((deadline - now).total_seconds())
    eligible_for_donation = remaining_seconds >= 60 * 60
    if remaining_seconds <= 0:
        recommendation = "estimate_elapsed"
    elif eligible_for_donation:
        recommendation = "pickup_estimate_available"
    else:
        recommendation = "no_off_site_pickup"

    return {
        "remaining_seconds": max(0, remaining_seconds),
        "remaining_minutes": max(0, remaining_seconds) // 60,
        "venue_pickup_deadline": deadline.isoformat(),
        "food_cooked_at": cooked_at.isoformat(),
        "venue_setting": venue_setting,
        "food_category": food_category,
        "ambient_temperature_c": temperature,
        "temperature_source": temperature_source,
        "max_window_minutes": max_window_minutes,
        "eligible_for_donation": eligible_for_donation,
        "recommendation": recommendation,
        "policy": PROTOTYPE_POLICY,
        "assumed": venue_setting == "indoor",
        "disclaimer": (
            "Prototype estimate only; not an official UAE food-safety rule or a food-safety determination. "
            "Follow venue policy and applicable authority guidance."
        ),
    }
