from __future__ import annotations

import os
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFError, TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    Flowable,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

from app.domain.record import RecordData

NAVY = colors.HexColor("#15324B")
TEAL = colors.HexColor("#147D79")
PALE = colors.HexColor("#EFF5F7")
RED = colors.HexColor("#A61B1B")


def _register_unicode_font() -> str:
    configured = os.getenv("RECORD_FONT_PATH")
    candidates = [
        Path(configured) if configured else None,
        Path("/System/Library/Fonts/Supplemental/Arial Unicode.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"),
        Path("/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf"),
    ]
    for candidate in candidates:
        if candidate is not None and candidate.is_file():
            try:
                pdfmetrics.registerFont(TTFont("RecordUnicode", str(candidate)))
            except TTFError as exc:
                raise RuntimeError(f"Unable to load Unicode record font: {candidate}") from exc
            return "RecordUnicode"
    raise RuntimeError(
        "No Unicode TrueType font found. Set RECORD_FONT_PATH to a Unicode .ttf file."
    )


def _shape_text(value: Any) -> str:
    text = str(value if value is not None else "not recorded")
    if not any("\u0600" <= char <= "\u06ff" for char in text):
        return text
    try:
        import arabic_reshaper
        from bidi.algorithm import get_display
    except ImportError as exc:
        raise RuntimeError("Arabic PDF rendering requires arabic-reshaper and python-bidi.") from exc
    return get_display(arabic_reshaper.reshape(text))


def _escape(value: Any) -> str:
    text = _shape_text(value)
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class _PageCountCanvas:
    def __new__(cls, *args: Any, **kwargs: Any):
        from reportlab.pdfgen.canvas import Canvas

        class NumberedCanvas(Canvas):
            def __init__(self, *canvas_args: Any, **canvas_kwargs: Any):
                canvas_kwargs["invariant"] = 1
                super().__init__(*canvas_args, **canvas_kwargs)
                self._saved_page_states: list[dict[str, Any]] = []

            def showPage(self) -> None:
                self._saved_page_states.append(dict(self.__dict__))
                self._startPage()

            def save(self) -> None:
                page_count = len(self._saved_page_states)
                for state in self._saved_page_states:
                    self.__dict__.update(state)
                    _draw_footer(
                        self,
                        self._footer_record_id,
                        self._footer_hash,
                        self._pageNumber,
                        page_count,
                        self._font_name,
                    )
                    Canvas.showPage(self)
                Canvas.save(self)

        return NumberedCanvas(*args, **kwargs)


def _paragraph(value: Any, style: ParagraphStyle) -> Paragraph:
    return Paragraph(_escape(value), style)


def _table(
    rows: list[list[Any]],
    font: str,
    widths: list[float] | None = None,
    header: bool = True,
    compact: bool = False,
) -> Table:
    cell_style = _styles(font)["compact_table" if compact else "table"]
    data = [[_paragraph(cell, cell_style) for cell in row] for row in rows]
    table = Table(data, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    commands: list[tuple[Any, ...]] = [
        ("FONTNAME", (0, 0), (-1, -1), font),
        ("FONTSIZE", (0, 0), (-1, -1), 6.5 if compact else 7.5),
        ("LEADING", (0, 0), (-1, -1), 7.5 if compact else 9.5),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5DC")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5 if compact else 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5 if compact else 4),
    ]
    if header:
        commands.extend([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ])
    else:
        commands.append(("ROWBACKGROUNDS", (0, 0), (-1, -1), [colors.white, PALE]))
    table.setStyle(TableStyle(commands))
    return table


_STYLE_CACHE: dict[str, dict[str, ParagraphStyle]] = {}


def _styles(font: str) -> dict[str, ParagraphStyle]:
    if font not in _STYLE_CACHE:
        base = getSampleStyleSheet()
        _STYLE_CACHE[font] = {
            "title": ParagraphStyle("RecordTitle", parent=base["Title"], fontName=font, fontSize=19, leading=23, textColor=NAVY, alignment=TA_CENTER, spaceAfter=2),
            "subtitle": ParagraphStyle("RecordSubtitle", parent=base["Normal"], fontName=font, fontSize=9, leading=12, textColor=TEAL, alignment=TA_CENTER, spaceAfter=8),
            "heading": ParagraphStyle("RecordHeading", parent=base["Heading2"], fontName=font, fontSize=11, leading=14, textColor=NAVY, spaceBefore=8, spaceAfter=4, keepWithNext=True),
            "compact_heading": ParagraphStyle("RecordCompactHeading", parent=base["Heading2"], fontName=font, fontSize=8, leading=9, textColor=NAVY, spaceBefore=3, spaceAfter=2, keepWithNext=True),
            "body": ParagraphStyle("RecordBody", parent=base["BodyText"], fontName=font, fontSize=8, leading=11, spaceAfter=3),
            "table": ParagraphStyle("RecordTable", parent=base["BodyText"], fontName=font, fontSize=7.5, leading=9.5, splitLongWords=True),
            "compact_table": ParagraphStyle("RecordCompactTable", parent=base["BodyText"], fontName=font, fontSize=6.5, leading=7.5, splitLongWords=True),
            "banner": ParagraphStyle("RecordBanner", parent=base["BodyText"], fontName=font, fontSize=9, leading=12, textColor=colors.white, backColor=RED, borderPadding=4),
        }
    return _STYLE_CACHE[font]


def _section(story: list[Any], title: str, font: str, compact: bool = False) -> None:
    key = "compact_heading" if compact else "heading"
    story.append(Paragraph(_escape(title), _styles(font)[key]))


def _kv_table(data: dict[str, Any], font: str, compact: bool = False) -> Table:
    return _table(
        [["Field", "Value"], *[[key, value] for key, value in data.items()]],
        font,
        [58 * mm, 112 * mm],
        compact=compact,
    )


def _header_footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas._font_name = doc.font_name
    canvas._footer_record_id = doc.record_id
    canvas._footer_hash = doc.short_hash
    canvas.restoreState()


def _draw_footer(canvas: Any, record_id: str, short_hash: str, page: int, pages: int, font: str) -> None:
    canvas.saveState()
    canvas.setFont(font, 7)
    canvas.setFillColor(colors.HexColor("#526473"))
    canvas.drawString(18 * mm, 10 * mm, record_id)
    canvas.drawCentredString(A4[0] / 2, 10 * mm, f"Page {page} of {pages}")
    canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"{short_hash} · Hotel record")
    canvas.restoreState()


def _items_text(items: list[dict[str, Any]]) -> str:
    if not items:
        return "not recorded"
    rendered = []
    for item in items:
        quantity = item.get("qty_kg")
        amount = f"{quantity} kg" if isinstance(quantity, (int, float)) and quantity > 0 else "not recorded"
        rendered.append(f"{item.get('dish_id', 'not recorded')}: {amount}")
    return "; ".join(rendered)


def _common_summary(record: RecordData, font: str, story: list[Any]) -> None:
    style = _styles(font)
    title = {
        "donation": "Donation Handover Record",
        "compost": "Compost Handover Record",
        "combined": "Surplus Handling Record",
        "no_surplus": "Surplus Handling Record",
        "closed": "Rescue Closure Record",
    }[record.variant]
    story.extend([
        Paragraph(_escape(title), style["title"]),
        Paragraph(_escape("Hotel record, generated by SafiOps"), style["subtitle"]),
    ])
    badges = ["ESTIMATES"]
    if record.simulation_mode:
        badges.insert(0, "SIMULATED PARTNERS")
    story.append(Paragraph(_escape("  ·  ".join(badges)), style["body"]))
    if not record.integrity.get("verified"):
        story.append(Paragraph("CHAIN VERIFICATION FAILED", style["banner"]))
    _section(story, "Record info", font, compact=True)
    story.append(_kv_table({
        "Record ID": record.record_id,
        "Job ID": record.job_id,
        "Generated at": record.generated_at,
        "Template version": record.template_version,
        "Status": record.status,
    }, font, compact=True))
    _section(story, "Venue and event", font)
    story.append(_kv_table({
        "Property": record.venue.get("property"),
        "City": record.venue.get("city"),
        "Event": record.venue.get("event_name"),
        "Type": record.venue.get("event_type"),
        "Event date": record.venue.get("event_date"),
        "Service end time": record.venue.get("service_end_time"),
        "Guest count": record.venue.get("guest_count", "not recorded"),
        "Reporting contact": record.venue.get("reporting_contact_role"),
    }, font, compact=True))
    _section(story, "Food summary", font)
    food_rows: list[list[Any]] = [[
        "Dish", "Category", "Allergens (declared by venue)", "Halal (declared by venue)",
        "Holding", "Confirmed kg", "Outcome",
    ]]
    for item in record.food_summary:
        qty = item.get("confirmed_quantity_kg")
        amount = "not recorded" if qty is None else f"{qty:.3f}" + (" (estimated)" if item.get("quantity_estimated") else "")
        food_rows.append([
            item.get("dish", "not recorded"),
            item.get("category", "not recorded"),
            ", ".join(item.get("allergens") or []) or "not recorded",
            item.get("halal", "not recorded"),
            item.get("holding", "not recorded"),
            amount,
            item.get("outcome", "not recorded"),
        ])
    story.append(_table(food_rows, font, [24 * mm, 20 * mm, 33 * mm, 27 * mm, 17 * mm, 24 * mm, 25 * mm]))
    _section(story, "Totals and estimates", font)
    totals = record.totals
    if not totals.get("reconciles"):
        story.append(Paragraph("TOTALS DO NOT RECONCILE — verify the recorded quantities.", style["banner"]))
    impact = (
        f"{totals.get('co2e_kg')} kg CO2e (estimate; factor {totals.get('co2e_factor')} from {totals.get('co2e_source')})"
        if totals.get("co2e_kg") is not None else "not calculated"
    )
    if totals.get("illustrative_placeholder"):
        impact += " — illustrative placeholder"
    story.append(_kv_table({
        "Confirmed kg": totals.get("confirmed_kg"),
        "Donated kg": totals.get("donated_kg"),
        "Composted kg": totals.get("composted_kg"),
        "Manual decision kg": totals.get("manual_kg"),
        "Meals": f"{totals.get('meals_estimate')} (estimate; {totals.get('meals_per_kg')} kg per meal)",
        "CO2e": impact,
    }, font))
    _section(story, "Integrity", font)
    integrity = record.integrity
    story.append(_kv_table({
        "Event count": integrity.get("event_count"),
        "First hash": str(integrity.get("first_hash", ""))[:16] + "…",
        "Last hash": str(integrity.get("last_hash", ""))[:16] + "…",
        "Chain verification": "verified" if integrity.get("verified") else "FAILED",
    }, font))
    story.append(Paragraph(
        f"Full first hash: {_escape(integrity.get('first_hash'))}<br/>Full last hash: {_escape(integrity.get('last_hash'))}",
        style["body"],
    ))


def _render_no_surplus(record: RecordData, font: str) -> bytes:
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.utils import simpleSplit

    buffer = BytesIO()
    canvas = Canvas(buffer, pagesize=A4, invariant=1)
    canvas.setTitle("Surplus Handling Record")
    canvas.setAuthor("SafiOps")
    width, height = A4
    left = 15 * mm
    right = width - 15 * mm
    y = height - 14 * mm

    def draw_line(value: Any, *, size: float = 6.4, color: Any = colors.black) -> None:
        nonlocal y
        canvas.setFont(font, size)
        canvas.setFillColor(color)
        for line in simpleSplit(_shape_text(value), font, size, right - left):
            canvas.drawString(left, y, line)
            y -= size + 2

    def heading(value: str) -> None:
        nonlocal y
        y -= 2
        draw_line(value, size=7.6, color=NAVY)
        y -= 1

    def warning(value: str) -> None:
        nonlocal y
        canvas.setFillColor(RED)
        canvas.roundRect(left, y - 10, right - left, 12, 2, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont(font, 7.6)
        canvas.drawString(left + 3, y - 6, _shape_text(value))
        y -= 14

    def field(label: str, value: Any) -> None:
        draw_line(f"{label}: {value if value is not None else 'not recorded'}")

    draw_line("Surplus Handling Record", size=13, color=NAVY)
    draw_line("Hotel record, generated by SafiOps", size=7.2, color=TEAL)
    draw_line("SIMULATED PARTNERS · ESTIMATES" if record.simulation_mode else "ESTIMATES")
    if not record.integrity.get("verified"):
        warning("CHAIN VERIFICATION FAILED")

    heading("Record info")
    for label, value in (
        ("Record ID", record.record_id),
        ("Job ID", record.job_id),
        ("Generated at", record.generated_at),
        ("Template version", record.template_version),
        ("Status", record.status),
    ):
        field(label, value)
    heading("Venue and event")
    for label, value in (
        ("Property / city", f"{record.venue.get('property')} / {record.venue.get('city')}"),
        ("Event / type", f"{record.venue.get('event_name')} / {record.venue.get('event_type')}"),
        ("Event date", record.venue.get("event_date")),
        ("Service end time", record.venue.get("service_end_time")),
        ("Guest count", record.venue.get("guest_count")),
        ("Reporting contact by role", record.venue.get("reporting_contact_role")),
    ):
        field(label, value)
    heading("Food summary")
    food_table = _table([[
        "Dish", "Category", "Allergens (declared by venue)", "Halal (declared by venue)",
        "Holding", "Confirmed kg", "Outcome",
    ], ["No surplus", "not recorded", "not recorded", "not recorded", "not recorded", "0 kg", "no surplus"]],
        font, [24 * mm, 20 * mm, 33 * mm, 27 * mm, 17 * mm, 24 * mm, 25 * mm], compact=True)
    _, food_table_height = food_table.wrap(right - left, y)
    food_table.drawOn(canvas, left, y - food_table_height)
    y -= food_table_height + 2
    heading("Confirmations")
    for label, value in (
        ("End-of-service answer / time", f"{record.confirmations.get('end_of_service_answer')} / {record.confirmations.get('end_of_service_at')}"),
        ("Untouched, never served, back-of-house", record.confirmations.get("untouched_never_served_back_of_house")),
        ("Confirmed by role / time", f"{record.confirmations.get('confirmed_by_role')} / {record.confirmations.get('confirmed_at')}"),
        ("Served or guest-return items", ", ".join(record.confirmations.get("served_or_guest_return_items") or []) or "not recorded"),
        ("Food-only photos taken", record.confirmations.get("food_photo_count", "not recorded")),
    ):
        field(label, value)
    heading("Time and safety")
    for label, value in record.time_and_safety.items():
        field(label.replace("_", " "), value)
    heading("Totals and estimates")
    field(
        "Confirmed / donated / composted / manual / unresolved kg",
        " / ".join(str(record.totals.get(key, 0)) for key in (
            "confirmed_kg", "donated_kg", "composted_kg", "manual_kg", "unresolved_kg",
        )),
    )
    field("Meals", f"{record.totals.get('meals_estimate', 0)} (estimate)")
    field("CO2e", "not calculated")
    if not record.totals.get("reconciles"):
        warning("TOTALS DO NOT RECONCILE")
    heading("Integrity")
    field("Event count", record.integrity.get("event_count"))
    field("Chain verification", "verified" if record.integrity.get("verified") else "FAILED")
    field("First hash (full)", record.integrity.get("first_hash"))
    field("Last hash (full)", record.integrity.get("last_hash"))
    heading("No-surplus outcome")
    field("Outcome", "no surplus")
    field("Heads-up cancelled at", record.time_and_safety.get("heads_up_cancelled_at"))
    field("Slot released at", record.time_and_safety.get("slot_released_at"))
    heading("Decision trail")
    for item in record.decision_trail:
        draw_line(f"{item.get('event')} · {item.get('role')} · {item.get('at')} · {item.get('reason')}")
    heading("Timeline")
    for item in record.timeline:
        draw_line(f"{item.get('event')} · {item.get('at')} · {item.get('role')} · {item.get('summary')}")
    heading("Notes and disclaimers")
    draw_line(record.disclaimer, size=6.2)
    if y < 15 * mm:
        raise RuntimeError("No-surplus record content exceeds the one-page layout.")
    _draw_footer(canvas, record.record_id, str(record.integrity.get("last_hash", ""))[:12], 1, 1, font)
    canvas.showPage()
    canvas.save()
    return buffer.getvalue()


def _append_details(record: RecordData, font: str, story: list[Any]) -> None:
    style = _styles(font)
    story.append(Spacer(1, 2 * mm))
    story.append(PageBreak())
    _section(story, "Confirmations", font)
    confirmations = record.confirmations
    story.append(_kv_table({
        "End-of-service answer": confirmations.get("end_of_service_answer"),
        "End-of-service time": confirmations.get("end_of_service_at"),
        "Untouched, never served, back-of-house": confirmations.get("untouched_never_served_back_of_house"),
        "Confirmed by role": confirmations.get("confirmed_by_role"),
        "Confirmation time": confirmations.get("confirmed_at"),
        "Served or guest-return items": ", ".join(confirmations.get("served_or_guest_return_items") or []) or "not recorded",
        "Food-only photos taken": confirmations.get("food_photo_count", "not recorded"),
    }, font))
    _section(story, "Time and safety", font)
    story.append(_kv_table(record.time_and_safety, font))

    if record.variant in {"donation", "combined"}:
        _section(story, "Donation handover", font)
        for donation in record.donations or [{}]:
            _section(story, f"Allocation {donation.get('allocation_id', 'not recorded')}", font)
            story.append(_kv_table({
                "Recipient": donation.get("recipient_name"),
                "Recipient type": donation.get("recipient_type"),
                "Request / booking reference": donation.get("reference"),
                "Items and kilograms": _items_text(donation.get("items") or []),
                "Allocation kg": donation.get("total_qty_kg"),
                "Transport mode": donation.get("transport_mode"),
                "Provider": donation.get("provider"),
                "Temperature-controlled vehicle": donation.get("temperature_controlled"),
                "Requested ETA (minutes)": donation.get("requested_eta_minutes"),
                "Pickup time": donation.get("pickup_at"),
                "Pickup handler role": donation.get("pickup_role"),
                "Pickup temperature (°C)": donation.get("pickup_temperature_c"),
                "Pickup code verified": f"{donation.get('pickup_verified')} · {donation.get('pickup_verified_at')}",
                "Delivery time": donation.get("delivery_at"),
                "Delivery PIN verified": f"{donation.get('delivery_verified')} · {donation.get('delivery_verified_at')}",
                "Condition": donation.get("condition"),
                "Rejected items": donation.get("rejected_items") or "not recorded",
                "Recipient acknowledgement": f"recorded in system · {donation.get('acknowledged_at')}",
            }, font))
            if os.getenv("SIGNATURE_LINES", "false").strip().lower() in {"1", "true", "yes"}:
                story.append(Paragraph(
                    "Recipient handler role signature: ____________________  "
                    "Venue representative role signature: ____________________",
                    style["body"],
                ))
        _section(story, "Offers", font)
        offer_rows = [["Recipient", "Offered at", "Responded at", "Response", "Reason"]]
        offer_rows.extend([[
            row.get("recipient"),
            row.get("offered_at"),
            row.get("responded_at"),
            row.get("response"),
            row.get("reason"),
        ] for row in record.offers])
        story.append(_table(offer_rows, font, [34 * mm, 32 * mm, 35 * mm, 22 * mm, 51 * mm]))
    if record.variant in {"compost", "combined"}:
        _section(story, "Compost diversion", font)
        reasons = record.compost.get("reasons") or []
        reason_rows = [["Item / batch", "Reason code", "Decided by", "Time", "Event reference"]]
        reason_rows.extend([[row.get("item"), row.get("reason_code"), row.get("decided_by"), row.get("at"), row.get("reference")] for row in reasons])
        story.append(_table(reason_rows, font, [34 * mm, 40 * mm, 28 * mm, 42 * mm, 36 * mm]))
        story.append(_kv_table({
            "Compost partner": record.compost.get("partner"),
            "Booking ID": record.compost.get("booking_id"),
            "Requested collection": record.compost.get("requested_collection_time"),
            "Actual collection": record.compost.get("actual_collection_time"),
            "Collection code verified": f"{record.compost.get('collection_code_verified')} · {record.compost.get('collection_code_verified_at')}",
            "Handler role": record.compost.get("handler_role"),
            "Weight handed over (kg)": record.compost.get("weight_kg"),
            "Weight estimated": record.compost.get("weight_estimated"),
            "Segregation": record.compost.get("segregation"),
            "Holding location": record.compost.get("holding_location"),
            "Holding time until collection": record.compost.get("holding_time_until_collection"),
        }, font))
        story.append(Paragraph(
            f"Planned diversion from landfill: {record.compost.get('weight_kg', 0)} kg. "
            "Final processing is not verified by this record.",
            style["body"],
        ))

    if record.variant in {"donation", "combined"}:
        _section(story, "Offer reconciliation", font)
        story.append(_table([
            ["Heads-up size class", "Actual confirmed quantity", "Variance types"],
            [
                record.venue.get("heads_up_size_class", "not recorded"),
                f"{record.totals.get('confirmed_kg', 'not recorded')} kg",
                ", ".join(record.venue.get("variance_types") or []) or "not recorded",
            ],
        ], font, [47 * mm, 55 * mm, 72 * mm]))

    _section(story, "Decision trail", font)
    decisions = [["Event", "Role", "Time", "Summary", "Reason"]]
    decisions.extend([[
        row.get("event"), row.get("role"), row.get("at"), row.get("summary"), row.get("reason"),
    ] for row in record.decision_trail])
    story.append(_table(decisions, font, [32 * mm, 22 * mm, 35 * mm, 52 * mm, 39 * mm]))

    _section(story, "Timeline", font)
    timeline = [["Event", "Time", "Role", "Summary"]]
    timeline.extend([[row.get("event"), row.get("at"), row.get("role"), row.get("summary")] for row in record.timeline])
    story.append(_table(timeline, font, [36 * mm, 39 * mm, 26 * mm, 79 * mm]))
    _section(story, "Notes and disclaimers", font)
    story.append(Paragraph(_escape(record.disclaimer), style["body"]))


V2_EMERALD = colors.HexColor("#176844")
V2_EMERALD_TINT = colors.HexColor("#ECFDF5")
V2_AMBER = colors.HexColor("#D97706")
V2_AMBER_TINT = colors.HexColor("#FFFBEB")
V2_RED = colors.HexColor("#DC2626")
V2_RED_TINT = colors.HexColor("#FEF2F2")
V2_CHARCOAL = colors.HexColor("#1F2937")
V2_MUTED = colors.HexColor("#6B7280")
V2_BORDER = colors.HexColor("#E5E7EB")
V2_CARD = colors.HexColor("#F9FAFB")
_V2_PAGE_WIDTH, _V2_PAGE_HEIGHT = A4
_V2_LEFT = 14 * mm
_V2_TOP = 12 * mm
_V2_CONTENT_WIDTH = _V2_PAGE_WIDTH - 2 * _V2_LEFT
_V2_FOOTER_SPACE = 24 * mm


class _V2StatusBadge(Flowable):
    def __init__(self, label: str, fill: Any, font: str, width: float):
        super().__init__()
        self.label = label
        self.fill = fill
        self.font = font
        self.width = width
        self.height = 20

    def wrap(self, available_width: float, available_height: float) -> tuple[float, float]:
        return self.width, self.height

    def draw(self) -> None:
        self.canv.setFillColor(self.fill)
        self.canv.roundRect(0, 1, self.width, self.height - 2, 5, fill=1, stroke=0)
        self.canv.setFillColor(colors.white)
        self.canv.setFont(self.font, 7)
        self.canv.drawCentredString(self.width / 2, 7.2, self.label)


def _v2_styles(font: str) -> dict[str, ParagraphStyle]:
    return {
        "title": ParagraphStyle(
            "RecordV2Title", fontName=font, fontSize=14, leading=16,
            textColor=V2_CHARCOAL, spaceAfter=0,
        ),
        "subtitle": ParagraphStyle(
            "RecordV2Subtitle", fontName=font, fontSize=7.2, leading=9,
            textColor=V2_AMBER, spaceAfter=0,
        ),
        "section": ParagraphStyle(
            "RecordV2Section", fontName=font, fontSize=8.5, leading=10,
            textColor=V2_EMERALD, spaceBefore=3, spaceAfter=2,
        ),
        "body": ParagraphStyle(
            "RecordV2Body", fontName=font, fontSize=7.2, leading=8.4,
            textColor=V2_CHARCOAL, splitLongWords=False, spaceAfter=0,
        ),
        "small": ParagraphStyle(
            "RecordV2Small", fontName=font, fontSize=6.6, leading=7.6,
            textColor=V2_CHARCOAL, splitLongWords=False, spaceAfter=0,
        ),
        "table": ParagraphStyle(
            "RecordV2Table", fontName=font, fontSize=6.5, leading=7.4,
            textColor=V2_CHARCOAL, splitLongWords=False, spaceAfter=0,
        ),
        "table_header": ParagraphStyle(
            "RecordV2TableHeader", fontName=font, fontSize=6.4, leading=7.2,
            textColor=colors.white, splitLongWords=False, spaceAfter=0,
        ),
        "kpi_label": ParagraphStyle(
            "RecordV2KpiLabel", fontName=font, fontSize=6.2, leading=7,
            textColor=V2_MUTED, spaceAfter=1,
        ),
        "kpi_value": ParagraphStyle(
            "RecordV2KpiValue", fontName=font, fontSize=10, leading=11.5,
            textColor=V2_CHARCOAL, spaceAfter=0,
        ),
        "badge": ParagraphStyle(
            "RecordV2Badge", fontName=font, fontSize=7, leading=8.5,
            textColor=colors.white, alignment=TA_CENTER, spaceAfter=0,
        ),
        "cell": ParagraphStyle(
            "RecordV2Cell", fontName=font, fontSize=6.5, leading=7.4,
            textColor=V2_CHARCOAL, splitLongWords=False, spaceAfter=0,
        ),
    }


def _v2_paragraph(value: Any, style: ParagraphStyle) -> Paragraph:
    return Paragraph(_escape(value if value not in (None, "") else "—"), style)


def _v2_table(
    rows: list[list[Any]],
    widths: list[float],
    font: str,
    *,
    header: bool = False,
    background: Any = colors.white,
    border: Any = V2_BORDER,
    padding: float = 3,
    span_last_row: bool = False,
) -> Table:
    styles = _v2_styles(font)
    data = []
    for row_index, row in enumerate(rows):
        cell_style = styles["table_header"] if header and row_index == 0 else styles["table"]
        data.append([
            cell if isinstance(cell, (Paragraph, Table)) else _v2_paragraph(cell, cell_style)
            for cell in row
        ])
    table = Table(data, colWidths=widths, hAlign="LEFT")
    commands: list[tuple[Any, ...]] = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.35, border),
        ("LEFTPADDING", (0, 0), (-1, -1), padding),
        ("RIGHTPADDING", (0, 0), (-1, -1), padding),
        ("TOPPADDING", (0, 0), (-1, -1), padding),
        ("BOTTOMPADDING", (0, 0), (-1, -1), padding),
        ("BACKGROUND", (0, 0), (-1, -1), background),
    ]
    if header:
        commands.extend([
            ("BACKGROUND", (0, 0), (-1, 0), V2_EMERALD),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ])
    if span_last_row:
        commands.append(("SPAN", (0, -1), (-1, -1)))
    table.setStyle(TableStyle(commands))
    return table


def _v2_key_value(label: str, value: Any, font: str) -> Paragraph:
    styles = _v2_styles(font)
    return Paragraph(
        f'<font color="#6B7280"><b>{_escape(label.upper())}</b></font><br/>'
        f'<font color="#1F2937">{_escape(value if value not in (None, "") else "—")}</font>',
        styles["cell"],
    )


def _v2_format_time(value: Any, *, include_date: bool = False) -> str:
    if not isinstance(value, str) or not value or value.casefold() == "not recorded":
        return "—"
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        zone = ZoneInfo(os.getenv("RECORD_TIMEZONE", "Asia/Dubai"))
        local = timestamp.astimezone(zone)
    except (ValueError, ZoneInfoNotFoundError):
        return _v2_human(value)
    return local.strftime("%d %b %Y, %H:%M GST" if include_date else "%H:%M")


def _v2_human(value: Any) -> str:
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if value is None or value == "" or value == "not recorded":
        return "—"
    raw = str(value).strip()
    normalized = raw.casefold().replace("-", "_").replace(" ", "_")
    translations = {
        "some_left": "Some food left over",
        "nothing_left": "No food left over",
        "yes": "Yes",
        "no": "No",
        "unknown": "Not confirmed",
        "hot": "Hot",
        "chilled": "Chilled",
        "ambient": "Room temperature",
        "sealed": "Sealed",
        "verified": "Verified",
        "manual": "Manual decision",
        "donated": "Donated",
        "composted": "Composted",
        "window_expired": "The prototype time estimate elapsed",
        "safe_window_expired": "The prototype time estimate elapsed",
        "venue_pickup_deadline_passed": "The pickup time estimate elapsed",
        "organiser_approved_compost_after_safe_window_expiry": "The organiser approved compost collection after the prototype estimate elapsed",
        "no_recipient_accepted": "No recipient accepted the food",
        "marked_unsafe_by_chef": "The kitchen marked the food as unsafe",
        "all_recipients_declined": "All recipients declined",
        "rescue_closed": "The food plan was closed",
        "not_confirmed": "Not confirmed",
    }
    if normalized in translations:
        return translations[normalized]
    return raw.replace("_", " ").replace("-", " ").strip().capitalize()


def _v2_number(value: Any, suffix: str = " kg") -> str:
    if isinstance(value, (int, float)):
        return f"{value:g}{suffix}"
    return "—"


def _v2_status(record: RecordData) -> tuple[str, Any, Any]:
    if record.variant == "no_surplus":
        return "NO SURPLUS", V2_EMERALD, V2_EMERALD_TINT
    if record.variant == "closed":
        return "CLOSED", V2_RED, V2_RED_TINT
    if record.variant == "compost":
        return "COMPOSTED", V2_AMBER, V2_AMBER_TINT
    if record.variant == "combined":
        return "DONATED", V2_EMERALD, V2_EMERALD_TINT
    return "DONATED", V2_EMERALD, V2_EMERALD_TINT


def _v2_reason(record: RecordData) -> str:
    decisions = record.decision_trail
    for decision in reversed(decisions):
        if decision.get("event") in {"RESCUE_CLOSED", "WINDOW_EXPIRED_DECISION", "SAFE_DISPOSAL_FALLBACK"}:
            reason = decision.get("reason") or decision.get("summary")
            if reason and reason != "not recorded":
                return _v2_human(reason)
    reasons = record.compost.get("reasons") or []
    if reasons:
        return _v2_human(reasons[-1].get("reason_code"))
    return _v2_human(record.time_and_safety.get("expired_window_decision"))


def _v2_timeline(record: RecordData, font: str) -> Table:
    major = {
        "CHEF_CONFIRMED",
        "POLICY_BLOCK",
        "WINDOW_EXPIRED",
        "WINDOW_EXPIRED_DECISION",
        "OFFER_ACCEPTED",
        "COMPOST_CONFIRMED",
        "RESCUE_CLOSED",
        "AUDIT_SEALED",
    }
    readable = {
        "CHEF_CONFIRMED": "Kitchen confirmed the food and handling details",
        "POLICY_BLOCK": "A safety rule blocked the proposed plan",
        "WINDOW_EXPIRED": "The prototype time estimate elapsed; human-food pickup stopped",
        "WINDOW_EXPIRED_DECISION": "The organiser chose the next safe step",
        "OFFER_ACCEPTED": "A recipient accepted the offer",
        "COMPOST_CONFIRMED": "Compost collection was confirmed",
        "RESCUE_CLOSED": "The food plan was closed",
        "AUDIT_SEALED": "The activity record was sealed",
    }
    combined: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in [*record.timeline, *record.decision_trail]:
        event = str(item.get("event") or "")
        at = str(item.get("at") or "")
        key = (event, at)
        if event not in major or key in seen:
            continue
        seen.add(key)
        combined.append(item)
    chosen = combined[:6]
    rows = [["TIME (GST)", "ROLE", "ACTION & SUMMARY"]]
    for item in chosen:
        event = str(item.get("event") or "")
        action = readable.get(event, _v2_human(event))
        if event == "OFFER_ACCEPTED":
            cancelled_offer = next(
                (offer for offer in record.offers if offer.get("response") == "accepted, then cancelled"),
                None,
            )
            if cancelled_offer:
                action = "Recipient accepted, but the plan was cancelled"
                reason = _v2_human(cancelled_offer.get("reason"))
                if reason != "—":
                    action += f": {reason}"
        if event == "WINDOW_EXPIRED_DECISION":
            reason = _v2_human(item.get("reason"))
            if reason != "—":
                action = f"{action}: {reason}"
        rows.append([
            _v2_format_time(item.get("at")),
            _v2_human(item.get("role")),
            action,
        ])
    return _v2_table(rows, [25 * mm, 26 * mm, _V2_CONTENT_WIDTH - 51 * mm], font, header=True, padding=2)


def _v2_flowable_height(flowable: Any, width: float) -> float:
    _, height = flowable.wrap(width, _V2_PAGE_HEIGHT * 4)
    return flowable.getSpaceBefore() + height + flowable.getSpaceAfter()


def _render_pdf_v2(record: RecordData, font: str) -> bytes:
    from reportlab.pdfgen.canvas import Canvas

    styles = _v2_styles(font)
    story: list[Any] = []
    badge_text, badge_color, badge_tint = _v2_status(record)
    title = Paragraph("EVENT SURPLUS HANDOVER RECORD", styles["title"])
    subtitle = Paragraph("SIMULATED PARTNERS  •  ESTIMATES ONLY  •  DEMO PROTOTYPE", styles["subtitle"])
    header_copy = Table([[title], [subtitle]], colWidths=[_V2_CONTENT_WIDTH - 42 * mm], hAlign="LEFT")
    header_copy.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    badge = _V2StatusBadge(badge_text, badge_color, font, 42 * mm)
    header = Table([[header_copy, badge]], colWidths=[_V2_CONTENT_WIDTH - 42 * mm, 42 * mm], hAlign="LEFT")
    header.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(header)
    story.append(Table([[""]], colWidths=[_V2_CONTENT_WIDTH], rowHeights=[1.5], style=TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), V2_EMERALD),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ])))

    status = "SEALED" if record.integrity.get("verified") and record.status == "SEALED" else _v2_human(record.status)
    metadata = [[
        _v2_key_value("Record ID", record.record_id, font),
        _v2_key_value("Date & time", _v2_format_time(record.generated_at, include_date=True), font),
        _v2_key_value("Property & event", f"{record.venue.get('property', '—')} · {record.venue.get('event_name', '—')}", font),
        _v2_key_value("Status", status, font),
    ]]
    meta = Table(metadata, colWidths=[_V2_CONTENT_WIDTH * fraction for fraction in (0.22, 0.26, 0.34, 0.18)], hAlign="LEFT")
    meta.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), V2_CARD),
        ("BOX", (0, 0), (-1, -1), 0.5, V2_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, V2_BORDER),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    story.extend([meta, Spacer(1, 3)])

    totals = record.totals
    kpis = [
        ("CONFIRMED (EST.)", _v2_number(totals.get("confirmed_kg"))),
        ("DONATED (FOOD BANK)", _v2_number(totals.get("donated_kg"))),
        ("COMPOSTED (DIVERTED)", _v2_number(totals.get("composted_kg"))),
        ("EST. MEALS (0.4 KG/EA)", _v2_human(totals.get("meals_estimate"))),
    ]
    kpi_cells = []
    for label, value in kpis:
        kpi_cells.append(Paragraph(
            f'<font color="#6B7280">{_escape(label)}</font><br/><font size="10"><b>{_escape(value)}</b></font>',
            styles["body"],
        ))
    kpi = Table([kpi_cells], colWidths=[_V2_CONTENT_WIDTH / 4] * 4, hAlign="LEFT")
    kpi.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (1, 0), V2_EMERALD_TINT),
        ("BACKGROUND", (2, 0), (2, 0), V2_AMBER_TINT if float(totals.get("composted_kg") or 0) > 0 else V2_EMERALD_TINT),
        ("BACKGROUND", (3, 0), (3, 0), V2_EMERALD_TINT),
        ("BOX", (0, 0), (-1, -1), 0.5, V2_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, V2_BORDER),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.extend([kpi, Spacer(1, 2)])
    warnings = []
    if not record.integrity.get("verified"):
        warnings.append("CHAIN VERIFICATION FAILED")
    if not totals.get("reconciles"):
        warnings.append("TOTALS DO NOT RECONCILE")
    if record.time_and_safety.get("window_expired") is True:
        warnings.append("VENUE PICKUP DEADLINE PASSED")
    if warnings:
        warning = Paragraph(
            _escape("  •  ".join(warnings)),
            ParagraphStyle(
                "RecordV2Warning", fontName=font, fontSize=7, leading=8.5,
                textColor=colors.white, alignment=TA_CENTER,
            ),
        )
        warning_box = Table([[warning]], colWidths=[_V2_CONTENT_WIDTH], hAlign="LEFT")
        warning_box.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), V2_RED if not record.integrity.get("verified") or not totals.get("reconciles") else V2_AMBER),
            ("BOX", (0, 0), (-1, -1), 0, V2_RED if not record.integrity.get("verified") or not totals.get("reconciles") else V2_AMBER),
            ("LEFTPADDING", (0, 0), (-1, -1), 3),
            ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ]))
        story.extend([warning_box, Spacer(1, 2)])

    def heading(text: str) -> None:
        story.append(Paragraph(_escape(text.upper()), styles["section"]))

    heading("1 — Food summary")
    food_rows: list[list[Any]] = [["DISH", "CATEGORY", "HOLDING", "HALAL / ALLERGENS", "WEIGHT", "OUTCOME"]]
    for item in record.food_summary:
        halal = _v2_human(item.get("halal"))
        allergens = ", ".join(item.get("allergens") or []) or "—"
        food_rows.append([
            item.get("dish", "—"),
            _v2_human(item.get("category")),
            _v2_human(item.get("holding")),
            f"{halal} / {allergens}",
            _v2_number(item.get("confirmed_quantity_kg")) if item.get("confirmed_quantity_kg") is not None else "—",
            _v2_human(item.get("outcome")),
        ])
    food_widths = [38 * mm, 21 * mm, 20 * mm, 45 * mm, 21 * mm, _V2_CONTENT_WIDTH - 145 * mm]
    story.append(_v2_table(food_rows, food_widths, font, header=True, padding=2))

    heading("2 — Safety & confirmation summary")
    safety = record.time_and_safety
    confirmations = record.confirmations
    temperature = safety.get("ambient_temperature_c")
    if isinstance(temperature, (float, int)):
        temperature_text = f"{temperature:g} °C ({_v2_human(safety.get('ambient_temperature_source'))})"
    else:
        temperature_text = "No live reading"
    window_text = " → ".join(filter(lambda value: value != "—", [
        _v2_format_time(safety.get("safe_window_start")),
        _v2_format_time(safety.get("safe_window_expiry")),
    ])) or "Not recorded"
    if safety.get("window_expired") is True:
        window_text += " · Expired"
    setting = _v2_human(safety.get("venue_setting"))
    category = _v2_human(safety.get("food_category"))
    time_limit = safety.get("prototype_time_limit_minutes")
    estimate_details = f"{setting} · {category}"
    if isinstance(time_limit, (int, float)):
        estimate_details += f" · {time_limit / 60:g} hour limit"
    estimate_details += f" · {window_text}"
    threshold = safety.get("human_alert_threshold")
    escalation = _v2_human(threshold)
    if safety.get("human_alert_at") not in (None, "not recorded"):
        escalation += f" · {_v2_format_time(safety.get('human_alert_at'))}"
    safety_cells = [
        ("CONFIRMED BY ROLE", f"{_v2_human(confirmations.get('confirmed_by_role'))} · {_v2_format_time(confirmations.get('confirmed_at'))}"),
        ("FOOD-ONLY PHOTOS", str(confirmations.get("food_photo_count", "—"))),
        ("UNTOUCHED, BACK-OF-HOUSE", _v2_human(confirmations.get("untouched_never_served_back_of_house"))),
        ("AMBIENT TEMPERATURE", temperature_text),
        ("PROTOTYPE TIME ESTIMATE", estimate_details),
        ("ESCALATION TRIGGER", escalation),
    ]
    safety_grid = [
        [_v2_key_value(label, value, font) for label, value in safety_cells[index:index + 3]]
        for index in (0, 3)
    ]
    safety_table = Table(safety_grid, colWidths=[_V2_CONTENT_WIDTH / 3] * 3, hAlign="LEFT")
    safety_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), V2_CARD),
        ("BOX", (0, 0), (-1, -1), 0.5, V2_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, V2_BORDER),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    story.append(safety_table)

    heading("3 — Handover details")
    handover_rows: list[list[Any]]
    if record.variant == "closed":
        handover_rows = [
            ["OUTCOME", "Closed without donation or compost collection"],
            ["REASON", _v2_reason(record)],
            ["CONFIRMED WEIGHT (EST.)", _v2_number(totals.get("confirmed_kg"))],
            ["DISPOSAL STATUS", "Not confirmed by this record"],
        ]
        stage_color, stage_tint = V2_RED, V2_RED_TINT
    elif record.variant == "no_surplus":
        handover_rows = [
            ["OUTCOME", "No surplus food remained after service"],
            ["HEADS-UP CANCELLED AT", _v2_format_time(safety.get("heads_up_cancelled_at"), include_date=True)],
            ["SLOT RELEASED AT", _v2_format_time(safety.get("slot_released_at"), include_date=True)],
            ["CONFIRMED WEIGHT (EST.)", _v2_number(totals.get("confirmed_kg"))],
            ["DISPOSAL STATUS", "Not applicable"],
        ]
        stage_color, stage_tint = V2_EMERALD, V2_EMERALD_TINT
    else:
        handover_rows = []
        stage_color = V2_AMBER if record.variant in {"compost", "combined"} else V2_EMERALD
        stage_tint = V2_AMBER_TINT if record.variant in {"compost", "combined"} else V2_EMERALD_TINT
        if record.variant in {"donation", "combined"}:
            donation = record.donations[0] if record.donations else {}
            handover_rows.extend([
                ["DONATION PARTNER", f"{_v2_human(donation.get('recipient_type'))} (simulated)"],
                ["ACCEPTED / HANDED OVER", _v2_number(donation.get("total_qty_kg"))],
                ["SCHEDULED VS ACTUAL PICKUP", f"ETA { _v2_human(donation.get('requested_eta_minutes')) } min · Actual {_v2_format_time(donation.get('pickup_at'))}"],
                ["ONE-TIME CODE VERIFIED", _v2_human(donation.get("pickup_verified") or donation.get("delivery_verified"))],
                ["HANDLER ROLE", _v2_human(donation.get("pickup_role"))],
            ])
        if record.variant in {"compost", "combined"}:
            compost = record.compost
            compost_reasons = compost.get("reasons") or []
            reason_text = _v2_human(compost_reasons[-1].get("reason_code")) if compost_reasons else "—"
            handover_rows.extend([
                ["COMPOST PARTNER", "Compost collection service (simulated)"],
                ["COLLECTION CODE VERIFIED", _v2_human(compost.get("collection_code_verified"))],
                ["REQUESTED VS ACTUAL PICKUP", f"Requested {_v2_format_time(compost.get('requested_collection_time'))} · Actual {_v2_format_time(compost.get('actual_collection_time'))}"],
                ["WEIGHT HANDED OVER (EST.)", _v2_number(compost.get("weight_kg"))],
                [f"ROUTING REASON: {reason_text}", ""],
            ])
    stage_table = _v2_table(
        handover_rows,
        [_V2_CONTENT_WIDTH * 0.31, _V2_CONTENT_WIDTH * 0.69],
        font,
        background=stage_tint,
        border=stage_color,
        padding=2.5,
        span_last_row=record.variant in {"compost", "combined"},
    )
    story.append(stage_table)

    heading("4 — Key event timeline")
    story.append(_v2_timeline(record, font))

    buffer = BytesIO()
    canvas = Canvas(buffer, pagesize=A4, invariant=1)
    canvas.setTitle("Event Surplus Handover Record")
    canvas.setAuthor("SafiOps")
    natural_height = sum(_v2_flowable_height(flowable, _V2_CONTENT_WIDTH) for flowable in story)
    available_height = _V2_PAGE_HEIGHT - _V2_TOP - _V2_FOOTER_SPACE
    scale = min(1.0, available_height / max(natural_height, 1))
    canvas.saveState()
    canvas.translate(_V2_LEFT * (1 - scale), _V2_TOP * (1 - scale))
    canvas.scale(scale, scale)
    y = _V2_PAGE_HEIGHT - _V2_TOP
    for flowable in story:
        space_before = flowable.getSpaceBefore()
        space_after = flowable.getSpaceAfter()
        _, height = flowable.wrap(_V2_CONTENT_WIDTH, _V2_PAGE_HEIGHT * 4)
        y -= space_before + height
        flowable.drawOn(canvas, _V2_LEFT, y)
        y -= space_after
    canvas.restoreState()

    integrity = record.integrity
    first_hash = str(integrity.get("first_hash") or "")[:8]
    last_hash = str(integrity.get("last_hash") or "")[:8]
    event_count = integrity.get("event_count", 0)
    canvas.saveState()
    canvas.setStrokeColor(V2_BORDER)
    canvas.setLineWidth(0.5)
    canvas.line(_V2_LEFT, 24 * mm, _V2_PAGE_WIDTH - _V2_LEFT, 24 * mm)
    canvas.setFont(font, 6.8)
    canvas.setFillColor(V2_MUTED)
    canvas.drawString(
        _V2_LEFT,
        18 * mm,
        f"Record Integrity: {'Verified' if integrity.get('verified') else 'Check required'} ({event_count} events)  •  Chain: {first_hash}... → {last_hash}...  •  Template v2.0",
    )
    canvas.setFont(font, 6.2)
    canvas.drawString(
        _V2_LEFT,
        12 * mm,
        "Simulation and estimates only. Not a food-safety certificate or official regulatory filing.",
    )
    canvas.drawRightString(_V2_PAGE_WIDTH - _V2_LEFT, 12 * mm, "Page 1 of 1")
    canvas.restoreState()
    canvas.showPage()
    canvas.save()
    return buffer.getvalue()


def render_pdf(record: RecordData) -> bytes:
    font = _register_unicode_font()
    return _render_pdf_v2(record, font)
