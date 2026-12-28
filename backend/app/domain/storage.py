from __future__ import annotations

import json
import hashlib
import os
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config import settings

DATA_DIR = settings.data_dir
DB_PATH = Path(os.getenv("SURPLUSOPS_DB_PATH", settings.sqlite_path))
_lock = threading.Lock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_storage() -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS portal_records (
                id TEXT PRIMARY KEY,
                service TEXT NOT NULL,
                status TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS simulation_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                batch_id TEXT NOT NULL,
                event_type TEXT NOT NULL,
                status TEXT NOT NULL,
                summary TEXT NOT NULL,
                metadata_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                previous_hash TEXT,
                event_hash TEXT
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS demo_jobs (
                batch_id TEXT PRIMARY KEY,
                snapshot_json TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS demo_commands (
                idempotency_key TEXT PRIMARY KEY,
                batch_id TEXT NOT NULL,
                response_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                setting_key TEXT PRIMARY KEY,
                setting_value TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS food_events (
                event_id TEXT PRIMARY KEY,
                event_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS record_pdf_cache (
                batch_id TEXT NOT NULL,
                variant TEXT NOT NULL,
                source_hash TEXT NOT NULL,
                generated_at TEXT NOT NULL,
                pdf_sha256 TEXT NOT NULL,
                pdf_bytes BLOB NOT NULL,
                PRIMARY KEY (batch_id, variant, source_hash)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS allocations (
                id TEXT PRIMARY KEY,
                job_id TEXT NOT NULL,
                recipient_id TEXT NOT NULL,
                recipient_name TEXT NOT NULL DEFAULT '',
                items_json TEXT NOT NULL DEFAULT '[]',
                transport_mode TEXT NOT NULL DEFAULT 'partner_vehicle',
                logistics_provider TEXT,
                eta_min INTEGER,
                temp_controlled_confirmed INTEGER,
                pickup_code TEXT NOT NULL DEFAULT '',
                delivery_code TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'OFFERED',
                total_qty_kg REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_allocations_job_id ON allocations(job_id)"
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS ai_cache (
                cache_key TEXT PRIMARY KEY,
                response_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS ai_calls (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                batch_id TEXT,
                provider TEXT NOT NULL,
                model TEXT NOT NULL,
                capability TEXT NOT NULL,
                latency_ms INTEGER NOT NULL,
                prompt_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                cached INTEGER NOT NULL DEFAULT 0,
                fallback_reason TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS recipient_stats (
                recipient_id TEXT PRIMARY KEY,
                offers INTEGER NOT NULL DEFAULT 0,
                accepts INTEGER NOT NULL DEFAULT 0,
                declines INTEGER NOT NULL DEFAULT 0,
                late_declines INTEGER NOT NULL DEFAULT 0,
                response_count INTEGER NOT NULL DEFAULT 0,
                avg_response_min REAL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS venue_stats (
                venue_key TEXT PRIMARY KEY,
                events INTEGER NOT NULL DEFAULT 0,
                avg_estimate_kg REAL,
                avg_actual_kg REAL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS job_memory_applied (
                batch_id TEXT PRIMARY KEY,
                updated_at TEXT NOT NULL
            )
            """
        )
        columns = {
            row["name"]
            for row in connection.execute("PRAGMA table_info(simulation_events)").fetchall()
        }
        if "previous_hash" not in columns:
            connection.execute("ALTER TABLE simulation_events ADD COLUMN previous_hash TEXT")
        if "event_hash" not in columns:
            connection.execute("ALTER TABLE simulation_events ADD COLUMN event_hash TEXT")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_events_batch_id ON simulation_events(batch_id, id)"
        )
        _backfill_event_hashes(connection)


def check_storage_ready() -> bool:
    required_tables = {"app_settings", "demo_jobs", "simulation_events"}
    with _connect() as connection:
        rows = connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        ).fetchall()
        return required_tables.issubset({row["name"] for row in rows})


GENESIS_HASH = "0" * 64


def _event_hash(
    previous_hash: str,
    batch_id: str,
    event_type: str,
    status: str,
    summary: str,
    metadata_json: str,
    created_at: str,
) -> str:
    event_json = json.dumps(
        {
            "batch_id": batch_id,
            "created_at": created_at,
            "event_type": event_type,
            "metadata": json.loads(metadata_json),
            "status": status,
            "summary": summary,
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(f"{previous_hash}\n{event_json}".encode("utf-8")).hexdigest()


def _backfill_event_hashes(connection: sqlite3.Connection) -> None:
    previous_by_batch: dict[str, str] = {}
    rows = connection.execute(
        """
        SELECT id, batch_id, event_type, status, summary, metadata_json, created_at,
               previous_hash, event_hash
        FROM simulation_events ORDER BY id ASC
        """
    ).fetchall()
    for row in rows:
        previous = previous_by_batch.get(row["batch_id"], GENESIS_HASH)
        if row["previous_hash"] is None or row["event_hash"] is None:
            digest = _event_hash(
                previous,
                row["batch_id"],
                row["event_type"],
                row["status"],
                row["summary"],
                row["metadata_json"],
                row["created_at"],
            )
            connection.execute(
                "UPDATE simulation_events SET previous_hash = ?, event_hash = ? WHERE id = ?",
                (previous, digest, row["id"]),
            )
        else:
            digest = row["event_hash"]
        previous_by_batch[row["batch_id"]] = digest


def verify_event_chain(events: list[dict[str, Any]]) -> bool:
    previous_hash = GENESIS_HASH
    for event in events:
        if event.get("previous_hash") != previous_hash:
            return False
        metadata_json = json.dumps(
            event["metadata"],
            sort_keys=True,
            separators=(",", ":"),
        )
        expected_hash = _event_hash(
            previous_hash,
            event["batch_id"],
            event["event_type"],
            event["status"],
            event["summary"],
            metadata_json,
            event["created_at"],
        )
        if event.get("event_hash") != expected_hash:
            return False
        previous_hash = expected_hash
    return True


def get_ai_cache(cache_key: str) -> dict[str, Any] | None:
    with _lock, _connect() as connection:
        row = connection.execute(
            "SELECT response_json FROM ai_cache WHERE cache_key = ?", (cache_key,)
        ).fetchone()
        return json.loads(row["response_json"]) if row is not None else None


def save_ai_cache(cache_key: str, response: dict[str, Any]) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            "INSERT OR REPLACE INTO ai_cache (cache_key, response_json, created_at) VALUES (?, ?, ?)",
            (cache_key, json.dumps(response, sort_keys=True), utc_now()),
        )


def save_ai_call(
    *, batch_id: str, provider: str, model: str, capability: str,
    latency_ms: int, prompt_tokens: int, output_tokens: int,
    cached: bool, fallback_reason: str,
) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT INTO ai_calls
            (batch_id, provider, model, capability, latency_ms, prompt_tokens,
             output_tokens, cached, fallback_reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (batch_id, provider, model, capability, latency_ms, prompt_tokens,
             output_tokens, 1 if cached else 0, fallback_reason, utc_now()),
        )


def get_recipient_stats() -> dict[str, dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT recipient_id, offers, accepts, declines, late_declines,
                   response_count, avg_response_min
            FROM recipient_stats
            """
        ).fetchall()
    return {row["recipient_id"]: dict(row) for row in rows}


def get_venue_stats(venue_key: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT venue_key, events, avg_estimate_kg, avg_actual_kg
            FROM venue_stats WHERE venue_key = ?
            """,
            (venue_key,),
        ).fetchone()
    return dict(row) if row is not None else None


def record_job_memory(
    batch_id: str,
    recipient_interactions: list[dict[str, Any]],
    venue_key: str,
    estimate_kg: float | None,
    actual_kg: float | None,
) -> bool:
    with _lock, _connect() as connection:
        already_applied = connection.execute(
            "SELECT 1 FROM job_memory_applied WHERE batch_id = ?",
            (batch_id,),
        ).fetchone()
        if already_applied:
            return False
        for interaction in recipient_interactions:
            recipient_id = str(interaction["recipient_id"])
            outcome = str(interaction["outcome"])
            response_min = interaction.get("response_min")
            current = connection.execute(
                "SELECT offers, accepts, declines, late_declines, response_count, avg_response_min "
                "FROM recipient_stats WHERE recipient_id = ?",
                (recipient_id,),
            ).fetchone()
            values = dict(current) if current else {
                "offers": 0,
                "accepts": 0,
                "declines": 0,
                "late_declines": 0,
                "response_count": 0,
                "avg_response_min": None,
            }
            response_count = int(values["response_count"])
            average = values["avg_response_min"]
            if isinstance(response_min, (int, float)) and response_min >= 0:
                average = (
                    float(response_min)
                    if average is None
                    else (float(average) * response_count + float(response_min)) / (response_count + 1)
                )
                response_count += 1
            connection.execute(
                """
                INSERT INTO recipient_stats
                (recipient_id, offers, accepts, declines, late_declines, response_count, avg_response_min)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(recipient_id) DO UPDATE SET
                    offers = excluded.offers,
                    accepts = excluded.accepts,
                    declines = excluded.declines,
                    late_declines = excluded.late_declines,
                    response_count = excluded.response_count,
                    avg_response_min = excluded.avg_response_min
                """,
                (
                    recipient_id,
                    int(values["offers"]) + 1,
                    int(values["accepts"]) + int(outcome == "accept"),
                    int(values["declines"]) + int(outcome == "decline"),
                    int(values["late_declines"]) + int(bool(interaction.get("late_decline"))),
                    response_count,
                    average,
                ),
            )
        if venue_key:
            row = connection.execute(
                "SELECT events, avg_estimate_kg, avg_actual_kg FROM venue_stats WHERE venue_key = ?",
                (venue_key,),
            ).fetchone()
            count = int(row["events"]) if row else 0
            next_count = count + 1
            old_estimate = row["avg_estimate_kg"] if row else None
            old_actual = row["avg_actual_kg"] if row else None
            avg_estimate = (
                (float(old_estimate) * count + float(estimate_kg)) / next_count
                if estimate_kg is not None and old_estimate is not None
                else float(estimate_kg) if estimate_kg is not None
                else old_estimate
            )
            avg_actual = (
                (float(old_actual) * count + float(actual_kg)) / next_count
                if actual_kg is not None and old_actual is not None
                else float(actual_kg) if actual_kg is not None
                else old_actual
            )
            connection.execute(
                """
                INSERT INTO venue_stats (venue_key, events, avg_estimate_kg, avg_actual_kg)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(venue_key) DO UPDATE SET
                    events = excluded.events,
                    avg_estimate_kg = excluded.avg_estimate_kg,
                    avg_actual_kg = excluded.avg_actual_kg
                """,
                (venue_key, next_count, avg_estimate, avg_actual),
            )
        connection.execute(
            "INSERT INTO job_memory_applied (batch_id, updated_at) VALUES (?, ?)",
            (batch_id, utc_now()),
        )
        return True


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_record_pdf_cache(batch_id: str, variant: str, source_hash: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            """
            SELECT generated_at, pdf_sha256, pdf_bytes
            FROM record_pdf_cache WHERE batch_id = ? AND variant = ? AND source_hash = ?
            """,
            (batch_id, variant, source_hash),
        ).fetchone()
    if row is None:
        return None
    return {
        "generated_at": row["generated_at"],
        "pdf_sha256": row["pdf_sha256"],
        "pdf_bytes": bytes(row["pdf_bytes"]),
    }


def save_record_pdf_cache(
    batch_id: str,
    variant: str,
    source_hash: str,
    generated_at: str,
    pdf_sha256: str,
    pdf_bytes: bytes,
) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT OR REPLACE INTO record_pdf_cache
            (batch_id, variant, source_hash, generated_at, pdf_sha256, pdf_bytes)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (batch_id, variant, source_hash, generated_at, pdf_sha256, pdf_bytes),
        )


def create_record(service: str, payload: dict[str, Any], status: str = "SIMULATED_RECEIVED") -> dict[str, Any]:
    record = {
        "id": f"{service[:4]}-{uuid.uuid4().hex[:10]}",
        "service": service,
        "status": status,
        "payload": payload,
        "created_at": utc_now(),
    }
    with _lock, _connect() as connection:
        connection.execute(
            "INSERT INTO portal_records(id, service, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (record["id"], service, status, json.dumps(payload), record["created_at"]),
        )
    return record


def list_records(service: str, limit: int = 50) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT id, service, status, payload_json, created_at FROM portal_records WHERE service = ? ORDER BY created_at DESC LIMIT ?",
            (service, limit),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "service": row["service"],
            "status": row["status"],
            "created_at": row["created_at"],
            "payload": json.loads(row["payload_json"]),
        }
        for row in rows
    ]


def delete_food_bank_event_notice(event_id: str) -> int:
    with _lock, _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, payload_json
            FROM portal_records
            WHERE service = ? AND status = 'SIMULATED_EVENT_NOTICE_SENT'
            """,
            ("uae-food-bank",),
        ).fetchall()
        matching_ids = [
            row["id"]
            for row in rows
            if (
                (payload := json.loads(row["payload_json"])).get("request_type") == "event_notice"
                and payload.get("event_id") == event_id
            )
        ]
        if not matching_ids:
            return 0
        placeholders = ",".join("?" for _ in matching_ids)
        cursor = connection.execute(
            f"DELETE FROM portal_records WHERE id IN ({placeholders})",
            matching_ids,
        )
        return cursor.rowcount


def list_all_records(limit: int = 250) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            """
            SELECT id, service, status, payload_json, created_at
            FROM portal_records ORDER BY created_at DESC LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "service": row["service"],
            "status": row["status"],
            "created_at": row["created_at"],
            "payload": json.loads(row["payload_json"]),
        }
        for row in rows
    ]


def add_event(
    batch_id: str,
    event_type: str,
    status: str,
    summary: str,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    created_at = utc_now()
    event_metadata = metadata or {}
    metadata_json = json.dumps(event_metadata, sort_keys=True, separators=(",", ":"))
    with _lock, _connect() as connection:
        previous_row = connection.execute(
            "SELECT event_hash FROM simulation_events WHERE batch_id = ? ORDER BY id DESC LIMIT 1",
            (batch_id,),
        ).fetchone()
        previous_hash = previous_row["event_hash"] if previous_row and previous_row["event_hash"] else GENESIS_HASH
        digest = _event_hash(
            previous_hash,
            batch_id,
            event_type,
            status,
            summary,
            metadata_json,
            created_at,
        )
        cursor = connection.execute(
            """
            INSERT INTO simulation_events(
                batch_id, event_type, status, summary, metadata_json, created_at,
                previous_hash, event_hash
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                batch_id,
                event_type,
                status,
                summary,
                metadata_json,
                created_at,
                previous_hash,
                digest,
            ),
        )
        event_id = cursor.lastrowid
    return {
        "id": event_id,
        "batch_id": batch_id,
        "event_type": event_type,
        "status": status,
        "summary": summary,
        "metadata": event_metadata,
        "created_at": created_at,
        "previous_hash": previous_hash,
        "event_hash": digest,
    }


def list_events(batch_id: str, limit: int | None = 100) -> list[dict[str, Any]]:
    with _connect() as connection:
        query = """
            SELECT id, batch_id, event_type, status, summary, metadata_json, created_at,
                   previous_hash, event_hash
            FROM simulation_events WHERE batch_id = ? ORDER BY id ASC
        """
        params: tuple[Any, ...] = (batch_id,)
        if limit is not None:
            query += " LIMIT ?"
            params = (batch_id, limit)
        rows = connection.execute(query, params).fetchall()
    return [
        {
            "id": row["id"],
            "batch_id": row["batch_id"],
            "event_type": row["event_type"],
            "status": row["status"],
            "summary": row["summary"],
            "metadata": json.loads(row["metadata_json"]),
            "created_at": row["created_at"],
            "previous_hash": row["previous_hash"],
            "event_hash": row["event_hash"],
        }
        for row in rows
    ]


def save_job(batch_id: str, snapshot: dict[str, Any], active: bool = True) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT INTO demo_jobs(batch_id, snapshot_json, active, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(batch_id) DO UPDATE SET
                snapshot_json = excluded.snapshot_json,
                active = excluded.active,
                updated_at = excluded.updated_at
            """,
            (batch_id, json.dumps(snapshot), int(active), utc_now()),
        )


def get_job(batch_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT snapshot_json FROM demo_jobs WHERE batch_id = ?",
            (batch_id,),
        ).fetchone()
    return json.loads(row["snapshot_json"]) if row else None


def get_job_update_info(batch_id: str) -> tuple[str, bool] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT updated_at, active FROM demo_jobs WHERE batch_id = ?",
            (batch_id,),
        ).fetchone()
    return (str(row["updated_at"]), bool(row["active"])) if row else None


def get_or_create_setting(setting_key: str, create_value: str) -> str:
    with _lock, _connect() as connection:
        connection.execute(
            "INSERT OR IGNORE INTO app_settings(setting_key, setting_value) VALUES (?, ?)",
            (setting_key, create_value),
        )
        row = connection.execute(
            "SELECT setting_value FROM app_settings WHERE setting_key = ?",
            (setting_key,),
        ).fetchone()
    if row is None:
        raise RuntimeError(f"Unable to load application setting {setting_key!r}.")
    return str(row["setting_value"])


def get_active_job() -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT snapshot_json FROM demo_jobs WHERE active = 1 ORDER BY updated_at DESC LIMIT 1"
        ).fetchone()
    return json.loads(row["snapshot_json"]) if row else None


def list_active_jobs() -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT snapshot_json FROM demo_jobs WHERE active = 1 ORDER BY updated_at DESC"
        ).fetchall()
    return [json.loads(row["snapshot_json"]) for row in rows]


def save_food_event(event_id: str, event: dict[str, Any]) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT INTO food_events(event_id, event_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(event_id) DO UPDATE SET
                event_json = excluded.event_json,
                updated_at = excluded.updated_at
            """,
            (event_id, json.dumps(event), utc_now()),
        )


def get_food_event(event_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT event_json FROM food_events WHERE event_id = ?",
            (event_id,),
        ).fetchone()
    return json.loads(row["event_json"]) if row else None


def delete_food_event(event_id: str) -> bool:
    with _lock, _connect() as connection:
        active_jobs = connection.execute(
            "SELECT batch_id, snapshot_json FROM demo_jobs WHERE active = 1"
        ).fetchall()
        snapshots = [(row, json.loads(row["snapshot_json"])) for row in active_jobs]
        if any(
            snapshot.get("event_id") == event_id
            and snapshot.get("status") != "DRAFT"
            and snapshot.get("status") != "SEALED"
            and not snapshot.get("cancelled")
            for _, snapshot in snapshots
        ):
            return False
        for row, snapshot in snapshots:
            if snapshot.get("event_id") != event_id:
                continue
            status = snapshot.get("status")
            if status == "DRAFT":
                snapshot.update({
                    "event_id": "",
                    "event_name": "Event menu",
                    "venue_name": "Venue details to confirm",
                    "pickup_location": "Venue details to confirm",
                    "pickup_location_coordinates": None,
                    "contact": "",
                    "dishes": [],
                    "allergens": [],
                })
                connection.execute(
                    "UPDATE demo_jobs SET snapshot_json = ?, updated_at = ? WHERE batch_id = ?",
                    (json.dumps(snapshot), utc_now(), row["batch_id"]),
                )
                continue
        cursor = connection.execute("DELETE FROM food_events WHERE event_id = ?", (event_id,))
        return cursor.rowcount > 0


def list_food_events() -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT event_json FROM food_events ORDER BY updated_at DESC"
        ).fetchall()
    return [json.loads(row["event_json"]) for row in rows]


def save_command_result(idempotency_key: str, batch_id: str, response: dict[str, Any]) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT INTO demo_commands(idempotency_key, batch_id, response_json, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (idempotency_key, batch_id, json.dumps(response), utc_now()),
        )


def get_command_result(idempotency_key: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT batch_id, response_json FROM demo_commands WHERE idempotency_key = ?",
            (idempotency_key,),
        ).fetchone()
    return (
        {"batch_id": row["batch_id"], "response": json.loads(row["response_json"])}
        if row
        else None
    )


# ---------------------------------------------------------------------------
# Allocation helpers
# ---------------------------------------------------------------------------

def save_allocation(allocation: dict[str, Any]) -> None:
    """Insert or replace an allocation record."""
    now = utc_now()
    with _lock, _connect() as connection:
        connection.execute(
            """
            INSERT INTO allocations(
                id, job_id, recipient_id, recipient_name, items_json,
                transport_mode, logistics_provider, eta_min,
                temp_controlled_confirmed, pickup_code, delivery_code,
                status, total_qty_kg, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET
                recipient_name = excluded.recipient_name,
                items_json = excluded.items_json,
                transport_mode = excluded.transport_mode,
                logistics_provider = excluded.logistics_provider,
                eta_min = excluded.eta_min,
                temp_controlled_confirmed = excluded.temp_controlled_confirmed,
                pickup_code = excluded.pickup_code,
                delivery_code = excluded.delivery_code,
                status = excluded.status,
                total_qty_kg = excluded.total_qty_kg,
                updated_at = excluded.updated_at
            """,
            (
                allocation["id"],
                allocation["job_id"],
                allocation["recipient_id"],
                allocation.get("recipient_name", ""),
                json.dumps(allocation.get("items", [])),
                allocation.get("transport_mode", "partner_vehicle"),
                allocation.get("logistics_provider"),
                allocation.get("eta_min"),
                (
                    1 if allocation.get("temp_controlled_confirmed") is True
                    else 0 if allocation.get("temp_controlled_confirmed") is False
                    else None
                ),
                allocation.get("pickup_code", ""),
                allocation.get("delivery_code", ""),
                allocation.get("status", "OFFERED"),
                float(allocation.get("total_qty_kg", 0)),
                allocation.get("created_at", now),
                now,
            ),
        )


def get_allocation(allocation_id: str) -> dict[str, Any] | None:
    with _connect() as connection:
        row = connection.execute(
            "SELECT * FROM allocations WHERE id = ?",
            (allocation_id,),
        ).fetchone()
    return _row_to_allocation(row) if row else None


def list_job_allocations(job_id: str) -> list[dict[str, Any]]:
    with _connect() as connection:
        rows = connection.execute(
            "SELECT * FROM allocations WHERE job_id = ? ORDER BY created_at ASC",
            (job_id,),
        ).fetchall()
    return [_row_to_allocation(row) for row in rows]


def update_allocation_status(allocation_id: str, status: str) -> None:
    with _lock, _connect() as connection:
        connection.execute(
            "UPDATE allocations SET status = ?, updated_at = ? WHERE id = ?",
            (status, utc_now(), allocation_id),
        )


def _row_to_allocation(row: Any) -> dict[str, Any]:
    tc = row["temp_controlled_confirmed"]
    return {
        "id": row["id"],
        "job_id": row["job_id"],
        "recipient_id": row["recipient_id"],
        "recipient_name": row["recipient_name"],
        "items": json.loads(row["items_json"]),
        "transport_mode": row["transport_mode"],
        "logistics_provider": row["logistics_provider"],
        "eta_min": row["eta_min"],
        "temp_controlled_confirmed": (
            True if tc == 1 else False if tc == 0 else None
        ),
        "pickup_code": row["pickup_code"],
        "delivery_code": row["delivery_code"],
        "status": row["status"],
        "total_qty_kg": row["total_qty_kg"],
        "created_at": row["created_at"],
    }
