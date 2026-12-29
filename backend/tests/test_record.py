from __future__ import annotations

import unittest
from io import BytesIO
from unittest.mock import patch

from pypdf import PdfReader

from app.domain.capabilities import create_portal_capabilities
from app.domain import record as record_domain
from app.domain.record import DISCLAIMER, build_record
from app.domain.record_pdf import render_pdf
from app.main import download_hotel_record, get_hotel_record


def _event(event_type: str, payload: dict | None = None, *, actor: str = "system") -> dict:
    return {
        "id": 1,
        "batch_id": "JOB-RECORD-1",
        "event_type": event_type,
        "status": "RECORDED",
        "summary": event_type.replace("_", " ").title(),
        "metadata": {"actor": actor, "payload": payload or {}},
        "created_at": "2026-01-05T12:00:00+00:00",
        "previous_hash": "0" * 64,
        "event_hash": "a" * 64,
    }


class HotelRecordTests(unittest.TestCase):
    def setUp(self) -> None:
        self.job = {
            "batch_id": "JOB-RECORD-1",
            "status": "SEALED",
            "venue_name": "Demo Hotel",
            "event_name": "Evening banquet",
            "event_id": "EVENT-1",
            "contact": "Jane Example +971 50 123 4567",
            "dishes": ["Arabic rice"],
            "estimated_weight_kg": 6,
            "confirmed_untouched_kg": 6,
            "donation_intent": {"size_class": "medium"},
            "reconcile": {"actual_weight_kg": 6, "variance_types": ["less_than_expected"]},
        }
        self.menu = {
            "city": "Dubai",
            "type": "Banquet",
            "start": "2026-01-05T08:00:00+04:00",
            "end": "2026-01-05T12:00:00+04:00",
            "guest_count": 40,
            "contact": "Jane Example +971 50 123 4567",
            "menu_items": [{
                "name": "Arabic rice",
                "category": "Main",
                "allergens": ["Dairy"],
                "halal": "yes",
                "holding": "hot",
            }],
        }
        self.events = [
            _event("CHEF_CONFIRMED", {"untouched_confirmed": True, "estimated_weight_kg": 6}, actor="chef"),
            _event("OFFER_SENT", {"recipient": "Food Bank"}),
            _event("OFFER_PARTIALLY_ACCEPTED", {
                "recipient": "Food Bank",
                "accepted_items": ["Arabic rice"],
            }, actor="recipient"),
            _event("COMPOST_REQUESTED", {"reason": "all recipients declined", "items": ["residual"]}),
            _event("COMPOST_CONFIRMED", actor="composter"),
            _event("AUDIT_SEALED"),
        ]
        self.allocations = [
            {
                "id": "ALLOC-1",
                "job_id": "JOB-RECORD-1",
                "recipient_id": "uae-food-bank",
                "recipient_name": "Food Bank",
                "items": [{"dish_id": "Arabic rice", "qty_kg": 3.5}],
                "transport_mode": "partner_vehicle",
                "logistics_provider": "Logistics partner (simulated)",
                "eta_min": 20,
                "temp_controlled_confirmed": True,
                "pickup_code": "PICKUP-SECRET",
                "delivery_code": "DELIVERY-SECRET",
                "status": "DELIVERED",
                "total_qty_kg": 3.5,
            },
            {
                "id": "ALLOC-2",
                "job_id": "JOB-RECORD-1",
                "recipient_id": "recipient-compost",
                "recipient_name": "Compost partner",
                "items": [{"dish_id": "Arabic rice", "qty_kg": 2.5}],
                "status": "ACCEPTED",
                "total_qty_kg": 2.5,
            },
        ]

    def _build(self, variant: str = "auto", *, chain_ok: bool = True):
        with (
            patch.object(record_domain, "get_job", return_value=self.job),
            patch.object(record_domain, "list_events", return_value=self.events),
            patch.object(record_domain, "list_job_allocations", return_value=self.allocations),
            patch.object(record_domain, "get_food_event", return_value=self.menu),
            patch.object(record_domain, "verify_event_chain", return_value=chain_ok),
        ):
            return build_record("JOB-RECORD-1", variant)

    def _pdf_text(self, record) -> tuple[bytes, str, int]:
        pdf = render_pdf(record)
        reader = PdfReader(BytesIO(pdf))
        return pdf, "\n".join(page.extract_text() or "" for page in reader.pages), len(reader.pages)

    def test_auto_selects_combined_and_reconciles_partial_acceptance_residual(self) -> None:
        record = self._build()
        self.assertEqual(record.variant, "combined")
        self.assertEqual(record.totals["confirmed_kg"], 6)
        self.assertEqual(record.totals["donated_kg"], 3.5)
        self.assertEqual(record.totals["composted_kg"], 2.5)
        self.assertTrue(record.totals["reconciles"])
        _, text, _ = self._pdf_text(record)
        self.assertLess(text.index("Donation handover"), text.index("Compost diversion"))
        self.assertLess(text.index("Compost diversion"), text.index("Offer reconciliation"))
        self.assertIn("Heads-up size class", text)

    def test_donation_and_compost_variants_render_expected_sections(self) -> None:
        self.job["reconcile"]["actual_weight_kg"] = 3.5
        self.allocations = [self.allocations[0]]
        donation = self._build("donation")
        _, donation_text, _ = self._pdf_text(donation)
        self.assertIn("Donation handover", donation_text)
        self.assertIn("Offers", donation_text)
        self.assertNotIn("Compost diversion", donation_text)

        self.allocations = [
            {
                "id": "ALLOC-2",
                "job_id": "JOB-RECORD-1",
                "recipient_id": "recipient-compost",
                "recipient_name": "Compost partner",
                "items": [{"dish_id": "Arabic rice", "qty_kg": 3.5}],
                "status": "ACCEPTED",
                "total_qty_kg": 3.5,
            },
        ]
        compost = self._build("compost")
        _, compost_text, _ = self._pdf_text(compost)
        self.assertIn("Compost diversion", compost_text)
        self.assertIn("Planned diversion from landfill", compost_text)

    def test_no_surplus_is_one_page_and_contains_release_timestamps(self) -> None:
        self.job["outcome"] = "no_surplus"
        self.job["estimated_weight_kg"] = 0
        self.job["confirmed_untouched_kg"] = 0
        self.events = [
            _event("END_OF_SERVICE_CONFIRMED", {"outcome": "nothing_left"}),
            _event("HEADS_UP_CANCELLED"),
            _event("AUDIT_SEALED"),
        ]
        self.allocations = []
        record = self._build()
        self.assertEqual(record.variant, "no_surplus")
        _, text, pages = self._pdf_text(record)
        self.assertEqual(pages, 1)
        self.assertIn("no surplus", text.lower())
        self.assertIn("Heads-up cancelled at", text)
        self.assertIn("Slot released at", text)

    def test_pdf_privacy_disclaimer_badge_and_deterministic_hash(self) -> None:
        record = self._build()
        first_pdf, text, _ = self._pdf_text(record)
        second_pdf, _, _ = self._pdf_text(record)
        self.assertEqual(first_pdf, second_pdf)
        self.assertIn("SIMULATED PARTNERS", text)
        self.assertIn(" ".join(DISCLAIMER.split()), " ".join(text.split()))
        self.assertNotIn("Jane Example", text)
        self.assertNotIn("+971 50 123 4567", text)
        self.assertNotIn("PICKUP-SECRET", text)
        self.assertNotIn("DELIVERY-SECRET", text)
        self.assertIn("Arabic rice", text)

    def test_unicode_arabic_font_is_embedded(self) -> None:
        record = self._build("donation")
        record.venue["property"] = "فندق دبي"
        record.food_summary[0]["dish"] = "مجبوس"
        pdf, text, _ = self._pdf_text(record)
        self.assertIn("/FontFile2", pdf.decode("latin-1"))
        self.assertTrue(any("\ufb50" <= char <= "\ufeff" for char in text))

    def test_manual_handover_residual_is_explicit_and_reconciles(self) -> None:
        self.job["human_takeover"] = True
        self.events.append(_event("HUMAN_TAKEOVER", {"reason": "Manual handover"}, actor="organiser"))
        self.allocations = [self.allocations[0]]
        record = self._build()

        self.assertEqual(record.totals["manual_kg"], 2.5)
        self.assertTrue(record.totals["reconciles"])
        manual_row = next(row for row in record.food_summary if row["dish"] == "Manual decision")
        self.assertEqual(manual_row["outcome"], "manual")
        _, text, _ = self._pdf_text(record)
        self.assertIn("Manual decision", text)
        self.assertIn("HUMAN_TAKEOVER", text)

    def test_broken_chain_and_total_mismatch_are_prominent(self) -> None:
        self.job["reconcile"]["actual_weight_kg"] = 7
        record = self._build(chain_ok=False)
        _, text, _ = self._pdf_text(record)
        self.assertFalse(record.integrity["verified"])
        self.assertFalse(record.totals["reconciles"])
        self.assertIn("CHAIN VERIFICATION FAILED", text)
        self.assertIn("TOTALS DO NOT RECONCILE", text)

    def test_accepted_then_cancelled_offer_is_history_not_a_donation(self) -> None:
        self.job["status"] = "COMPOST_REQUESTED"
        self.events = [
            _event("OFFER_SENT", {"recipient": "Food Bank"}),
            _event("OFFER_ACCEPTED", {
                "recipient": "uae-food-bank",
                "agent_rejected": True,
                "reason": "Not enough safe-window time remains.",
            }),
            _event("RESCUE_PLAN_CANCELLED", {
                "accepted_recipient": "uae-food-bank",
                "reason": "Not enough safe-window time remains.",
            }),
            _event("COMPOST_REQUESTED", {"reason": "safe window expired"}),
            _event("AUDIT_SEALED"),
        ]
        self.allocations = [{
            "id": "ALLOC-COMPOST",
            "job_id": "JOB-RECORD-1",
            "recipient_id": "recipient-compost",
            "recipient_name": "Compost partner (simulated)",
            "items": [{"dish_id": "Arabic rice", "qty_kg": 6}],
            "status": "ACCEPTED",
            "total_qty_kg": 6,
        }]

        record = self._build()

        self.assertEqual(record.variant, "compost")
        self.assertEqual(record.donations, [])
        self.assertEqual(record.food_summary[0]["outcome"], "composted")
        self.assertEqual(record.offers[0]["response"], "accepted, then cancelled")
        self.assertEqual(record.offers[0]["reason"], "Not enough safe-window time remains.")
        self.assertIn("RESCUE_PLAN_CANCELLED", [item["event"] for item in record.decision_trail])
        self.assertIn("RESCUE_PLAN_CANCELLED", [item["event"] for item in record.timeline])

    def test_json_and_pdf_routes_use_the_same_record_and_cache_pdf_digest(self) -> None:
        record = self._build()
        cache: dict[tuple[str, str, str], dict] = {}

        def save_cache(batch_id, variant, source_hash, generated_at, pdf_sha256, pdf_bytes):
            cache[(batch_id, variant, source_hash)] = {
                "generated_at": generated_at,
                "pdf_sha256": pdf_sha256,
                "pdf_bytes": pdf_bytes,
            }

        with (
            patch("app.main.build_record", return_value=record),
            patch("app.main.get_record_pdf_cache", side_effect=lambda *key: cache.get(key)),
            patch("app.main.save_record_pdf_cache", side_effect=save_cache) as save,
        ):
            authorization = f"Bearer {create_portal_capabilities('JOB-RECORD-1')['organiser']}"
            json_record = get_hotel_record("JOB-RECORD-1", authorization=authorization)
            first = download_hotel_record("JOB-RECORD-1", authorization=authorization)
            second = download_hotel_record("JOB-RECORD-1", authorization=authorization)

        self.assertEqual(json_record, record)
        self.assertEqual(first.body, second.body)
        self.assertEqual(first.headers["X-Record-SHA256"], cache[next(iter(cache))]["pdf_sha256"])
        self.assertEqual(save.call_count, 1)


if __name__ == "__main__":
    unittest.main()
