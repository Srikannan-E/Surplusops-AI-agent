from __future__ import annotations

import os
from io import BytesIO
from pathlib import Path
from typing import Any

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


def render_pdf(record: RecordData) -> bytes:
    font = _register_unicode_font()
    if record.variant == "no_surplus":
        return _render_no_surplus(record, font)
    buffer = BytesIO()
    doc = BaseDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title="Hotel record",
        author="SafiOps",
    )
    doc.font_name = font
    doc.record_id = record.record_id
    doc.short_hash = str(record.integrity.get("last_hash", ""))[:12]
    doc.chain_verified = bool(record.integrity.get("verified"))
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="record")
    doc.addPageTemplates([PageTemplate(id="record", frames=[frame], onPage=_header_footer)])
    story: list[Any] = []
    _common_summary(record, font, story)
    _append_details(record, font, story)
    doc.build(story, canvasmaker=_PageCountCanvas)
    return buffer.getvalue()
