"""
Seeded recipient data for SurplusOps demo.

ALL values are flagged 'assumed'. None have been verified with the UAE Food Bank,
any registered charity, or any compost partner. Do not use for real transfers.
"""
from __future__ import annotations

from app.domain.models import RecipientModel

# ---------------------------------------------------------------------------
# Seed data — all values assumed; show ASSUMED badge in the UI
# ---------------------------------------------------------------------------

RECIPIENTS: list[RecipientModel] = [
    RecipientModel(
        id="recipient-food-bank",
        name="UAE Food Bank",
        kind="food_bank",
        accepted_categories=["hot", "chilled", "ambient", "packaged"],
        min_qty_kg=0.0,
        max_qty_kg=500.0,
        diet_rules=[],
        hours="08:00–18:00 assumed",
        transport_mode="partner_vehicle",
        logistics_provider="Logistics partner (simulated)",
        vehicle_capacity_kg=None,  # unset — never assume
        temperature_controlled_vehicle=None,  # unknown — must be confirmed
        assumed=True,
    ),
    RecipientModel(
        id="recipient-charity-a",
        name="Registered Charity A (simulated)",
        kind="charity",
        # Limited to ambient / packaged only — no hot food (assumed restriction)
        accepted_categories=["ambient", "packaged"],
        min_qty_kg=20.0,   # assumed minimum — placeholder, not verified
        max_qty_kg=150.0,
        diet_rules=["no_pork"],
        hours="09:00–17:00 assumed",
        transport_mode="self_collect",
        logistics_provider=None,
        vehicle_capacity_kg=None,
        temperature_controlled_vehicle=None,
        assumed=True,
    ),
    RecipientModel(
        id="recipient-charity-b",
        name="Registered Charity B (simulated)",
        kind="charity",
        accepted_categories=["hot", "chilled", "ambient", "packaged"],
        min_qty_kg=5.0,    # assumed minimum
        max_qty_kg=300.0,
        diet_rules=[],
        hours="08:00–20:00 assumed",
        transport_mode="self_collect",
        logistics_provider=None,
        vehicle_capacity_kg=None,
        temperature_controlled_vehicle=None,
        assumed=True,
    ),
    RecipientModel(
        id="recipient-compost",
        name="Compost partner (simulated)",
        kind="compost_partner",
        accepted_categories=["hot", "chilled", "ambient", "packaged", "compost_only"],
        min_qty_kg=0.0,
        max_qty_kg=None,
        diet_rules=[],
        hours="Next available slot (assumed)",
        transport_mode="partner_vehicle",
        logistics_provider="Compost partner (simulated)",
        vehicle_capacity_kg=None,
        temperature_controlled_vehicle=False,  # not required for compost
        assumed=True,
    ),
]

_RECIPIENTS_BY_ID: dict[str, RecipientModel] = {r.id: r for r in RECIPIENTS}


def get_recipient(recipient_id: str) -> RecipientModel | None:
    return _RECIPIENTS_BY_ID.get(recipient_id)


def rank_recipients(
    weight_kg: float,
    item_categories: list[str],
    exclude_ids: set[str] | None = None,
) -> list[RecipientModel]:
    """Deterministically rank eligible recipients for the live rescue ladder."""
    eligible = eligible_recipients(weight_kg, item_categories, exclude_ids)
    # Human-consumption providers precede compost; explicit order is Food Bank, charities.
    rank_order = {"food_bank": 0, "charity": 1, "compost_partner": 2}
    return sorted(eligible, key=lambda recipient: rank_order.get(recipient.kind, 99))


def eligible_recipients(
    weight_kg: float,
    item_categories: list[str],
    exclude_ids: set[str] | None = None,
    kind: str | None = None,
) -> list[RecipientModel]:
    """Return recipients that can accept the given weight and categories.

    Rules (all assumed):
    - transport_mode must not be 'none'
    - weight_kg must be >= min_qty_kg
    - weight_kg must be <= max_qty_kg (if set)
    - at least one item_category must be in accepted_categories
    - recipient must not be in exclude_ids
    """
    excluded = exclude_ids or set()
    result = []
    for r in RECIPIENTS:
        if r.id in excluded:
            continue
        if kind is not None and r.kind != kind:
            continue
        if r.transport_mode == "none":
            continue
        if weight_kg < r.min_qty_kg:
            continue
        if r.max_qty_kg is not None and weight_kg > r.max_qty_kg:
            continue
        if item_categories and not any(cat in r.accepted_categories for cat in item_categories):
            continue
        result.append(r)
    return result
