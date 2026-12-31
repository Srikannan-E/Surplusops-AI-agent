from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


BASE_WINDOW_MINUTES = 60
WARM_AMBIENT_C = 25
HOT_AMBIENT_C = 32
WARM_WINDOW_MINUTES = 45
HOT_WINDOW_MINUTES = 30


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
    food_cooked_at: str | None,
    rescue_started_at: str,
    weather: dict[str, Any] | None,
) -> dict[str, Any]:
    rescue_started = _parse_time(rescue_started_at)
    if rescue_started is None:
        raise ValueError("Rescue start time must be a valid ISO-8601 timestamp.")

    reference = _parse_time(food_cooked_at) if food_cooked_at else None
    if reference is None or reference > rescue_started:
        reference = rescue_started
    elapsed_seconds = max(0, int((rescue_started - reference).total_seconds()))

    allowed_minutes = BASE_WINDOW_MINUTES
    ambient_temperature = None
    weather_adjustment = "none"
    if weather and weather.get("available") is True:
        temperature = weather.get("temperature_c")
        if isinstance(temperature, (int, float)):
            ambient_temperature = float(temperature)
            if ambient_temperature > HOT_AMBIENT_C:
                allowed_minutes = HOT_WINDOW_MINUTES
                weather_adjustment = "hot ambient conditions; assumed maximum 30-minute window"
            elif ambient_temperature > WARM_AMBIENT_C:
                allowed_minutes = WARM_WINDOW_MINUTES
                weather_adjustment = "warm ambient conditions; assumed maximum 45-minute window"

    remaining_seconds = max(0, min(BASE_WINDOW_MINUTES, allowed_minutes) * 60 - elapsed_seconds)
    remaining_minutes = remaining_seconds // 60
    return {
        "remaining_seconds": remaining_seconds,
        "remaining_minutes": remaining_minutes,
        "elapsed_since_reference_minutes": elapsed_seconds // 60,
        "reference_time": reference.isoformat(),
        "ambient_temperature_c": ambient_temperature,
        "weather_adjustment": weather_adjustment,
        "assumed": True,
        "policy": "demo-conservative-window-v2",
    }
