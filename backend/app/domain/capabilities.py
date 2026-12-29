from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import secrets
import time
from typing import Any

from app.config import settings
from app.domain.storage import get_or_create_setting

PORTAL_SCOPES = frozenset({"organiser", "food_bank", "driver", "charity", "compost"})
CAPABILITY_TTL_SECONDS = 180 * 24 * 60 * 60


def _secret() -> bytes:
    if settings.portal_capability_secret:
        return settings.portal_capability_secret.encode("utf-8")
    value = get_or_create_setting("portal_capability_secret", secrets.token_urlsafe(48))
    return value.encode("utf-8")


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def create_portal_capabilities(batch_id: str) -> dict[str, str]:
    expires_at = int(time.time()) + CAPABILITY_TTL_SECONDS
    result: dict[str, str] = {}
    secret = _secret()
    for scope in sorted(PORTAL_SCOPES):
        body = _encode(json.dumps({
            "batch_id": batch_id,
            "scope": scope,
            "expires_at": expires_at,
        }, separators=(",", ":"), sort_keys=True).encode("utf-8"))
        signature = _encode(hmac.new(secret, body.encode("ascii"), hashlib.sha256).digest())
        result[scope] = f"{body}.{signature}"
    return result


def verify_portal_capability(
    token: str | None,
    batch_id: str,
    allowed_scopes: set[str] | frozenset[str],
) -> bool:
    claims = read_portal_capability(token)
    return bool(
        claims
        and claims.get("batch_id") == batch_id
        and claims.get("scope") in allowed_scopes
    )


def read_portal_capability(token: str | None) -> dict[str, Any] | None:
    if not token or len(token) > 2048:
        return None
    try:
        body, signature = token.split(".", maxsplit=1)
        expected = _encode(hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            return None
        claims: dict[str, Any] = json.loads(_decode(body))
        if (
            not isinstance(claims.get("batch_id"), str)
            or claims.get("scope") not in PORTAL_SCOPES
            or not isinstance(claims.get("expires_at"), int)
            or claims["expires_at"] <= int(time.time())
        ):
            return None
        return claims
    except (ValueError, TypeError, KeyError, UnicodeDecodeError, binascii.Error, json.JSONDecodeError):
        return None
