from __future__ import annotations

import base64
import binascii
import io
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

try:
    from PIL import Image
except ImportError:
    Image = None


class DishObservation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dish_id: str = Field(min_length=1)
    detected: bool
    tray_count_min: int = Field(ge=0, le=1000)
    tray_count_max: int = Field(ge=0, le=1000)
    confidence: float = Field(ge=0, le=1)
    notes: str = Field(default="", max_length=500)


class LeftoverSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")
    observations: list[DishObservation] = Field(default_factory=list)
    unknown_items: list[str] = Field(default_factory=list, max_length=100)
    people_detected: bool = False


VISION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["observations", "unknown_items", "people_detected"],
    "properties": {
        "observations": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["dish_id", "detected", "tray_count_min", "tray_count_max", "confidence", "notes"],
                "properties": {
                    "dish_id": {"type": "string"}, "detected": {"type": "boolean"},
                    "tray_count_min": {"type": "integer"}, "tray_count_max": {"type": "integer"},
                    "confidence": {"type": "number"}, "notes": {"type": "string"},
                },
                "additionalProperties": False,
            },
        },
        "unknown_items": {"type": "array", "items": {"type": "string"}},
        "people_detected": {"type": "boolean"},
    },
    "additionalProperties": False,
}


def downscale_image(data_base64: str, mime_type: str, max_edge: int = 768) -> tuple[str, str]:
    if not data_base64:
        return "", mime_type
    if Image is None:
        raise RuntimeError("Image processing is unavailable on this server.")
    try:
        raw = base64.b64decode(data_base64, validate=True)
    except binascii.Error as exc:
        raise ValueError("Photo data is not valid base64.") from exc
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("Photo data must be 8 MB or smaller.")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.width * image.height > 40_000_000:
                raise ValueError("Photo dimensions are too large to process.")
            image.thumbnail((max_edge, max_edge))
            if image.mode not in {"RGB", "L"}:
                image = image.convert("RGB")
            output = io.BytesIO()
            output_mime = "image/jpeg"
            image.save(output, format="JPEG", quality=76, optimize=True, progressive=True)
    except Image.DecompressionBombError as exc:
        raise ValueError("Photo dimensions are too large to process.") from exc
    return base64.b64encode(output.getvalue()).decode("ascii"), output_mime


def validate_and_merge_photos(responses: list[dict[str, Any]], allowed_dish_ids: set[str]) -> dict[str, Any]:
    merged: dict[str, dict[str, Any]] = {}
    unknown: list[str] = []
    people_detected = False

    for response in responses:
        try:
            parsed = LeftoverSchema.model_validate(response)
        except Exception:
            continue
        people_detected = people_detected or parsed.people_detected
        unknown.extend(parsed.unknown_items)
        for observation in parsed.observations:
            if observation.dish_id not in allowed_dish_ids:
                unknown.append(observation.dish_id)
                continue
            previous = merged.get(observation.dish_id)
            if previous is None:
                merged[observation.dish_id] = observation.model_dump()
            else:
                previous["detected"] = previous["detected"] or observation.detected
                previous["tray_count_min"] = max(previous["tray_count_min"], observation.tray_count_min)
                previous["tray_count_max"] = max(previous["tray_count_max"], observation.tray_count_max)
                previous["confidence"] = max(previous["confidence"], observation.confidence)
                if observation.notes:
                    previous["notes"] = "; ".join(dict.fromkeys(filter(None, [previous["notes"], observation.notes])))[:500]

    return {
        "observations": list(merged.values()),
        "unknown_items": list(dict.fromkeys(unknown)),
        "people_detected": people_detected,
    }
