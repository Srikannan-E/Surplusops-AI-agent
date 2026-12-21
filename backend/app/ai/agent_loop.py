from __future__ import annotations

import os
from typing import Any, Callable

from app.agent_tools import TOOL_REGISTRY

from .router import ai_router


MAX_STEPS_PER_TRIGGER = 3


def allowed_actions(job: dict[str, Any]) -> list[dict[str, Any]]:
    status = job.get("status", "DRAFT")
    remaining = int(job.get("remaining_safe_seconds", 0))
    actions: list[dict[str, Any]] = []

    if status == "DRAFT":
        if not job.get("heads_up_sent"):
            actions.append({"name": "send_heads_up", "params": {"event_id": job.get("event_id", "")}})
        actions.append({"name": "send_reminder", "params": {"event_id": job.get("event_id", "")}})
    if job.get("end_of_service_outcome") == "nothing_left" or job.get("outcome") == "no_surplus":
        actions.append({"name": "release_slot", "params": {"event_id": job.get("event_id", "")}})
        actions.append({"name": "seal_audit_record", "params": {"batch_id": job.get("batch_id", "")}})
    if status in {"CONFIRMED", "OFFERING", "ACCEPTED", "PICKED_UP"}:
        has_eligible_recipient = (
            bool(job.get("recipient_options_considered"))
            if job.get("recipient_selection_required")
            else True
        )
        if has_eligible_recipient:
            recipient_names = job.get("recipient_options_considered") or [
                "UAE Food Bank", "Registered Charity A", "Registered Charity B",
            ]
            preferred_recipient = job.get("preferred_recipient_name", "UAE Food Bank")
            actions.append({"name": "rank_recipients", "params": {"recipient_names": recipient_names}})
            actions.append({"name": "send_offer", "params": {
                "recipient": preferred_recipient,
                "untouched_confirmed": job.get("untouched_confirmed") is True,
                "confirmed_items": job.get("approved_items", job.get("dishes", [])),
                "remaining_minutes": remaining // 60,
                "pickup_eta_minutes": 20,
            }})
    if status in {"OFFERING", "ACCEPTED", "PICKED_UP"}:
        actions.append({"name": "replan", "params": {"reason": "Re-evaluate after recipient response", "remaining_minutes": remaining // 60}})
    if remaining <= 900 and status in {"CONFIRMED", "OFFERING", "ACCEPTED", "PICKED_UP"}:
        actions.append({"name": "escalate_to_human", "params": {"reason": "The deterministic human-alert threshold was reached."}})
    if remaining == 0 and status in {"CONFIRMED", "OFFERING", "ACCEPTED", "PICKED_UP"}:
        actions.append({"name": "request_compost_booking", "params": {
            "reason": "Safe window expired",
            "weight_kg": float(job.get("estimated_weight_kg", 0)),
        }})
    if status == "COMPOST_REQUESTED":
        actions.append({"name": "request_compost_booking", "params": {
            "reason": "Compost collection remains the safe fallback",
            "weight_kg": float(job.get("estimated_weight_kg", 0)),
        }})
    if status == "SEALED":
        actions.append({"name": "seal_audit_record", "params": {"batch_id": job.get("batch_id", "")}})

    deduplicated: list[dict[str, Any]] = []
    seen: set[str] = set()
    for action in actions:
        if action["name"] not in seen:
            deduplicated.append(action)
            seen.add(action["name"])
    return deduplicated


def _extract_choice(content: Any) -> tuple[str | None, dict[str, Any] | None]:
    if not isinstance(content, dict):
        return None, None
    tool_calls = content.get("tool_calls")
    if isinstance(tool_calls, list) and tool_calls:
        call = tool_calls[0]
        function = call.get("function") if isinstance(call, dict) else None
        if isinstance(function, dict):
            name = function.get("name")
            args = function.get("arguments", {})
            return str(name) if name else None, args if isinstance(args, dict) else None
    name = content.get("name")
    args = content.get("args")
    if isinstance(name, str):
        return name, args if isinstance(args, dict) else None
    return None, None


def run_agent_loop(
    job: dict[str, Any],
    trigger: str,
    *,
    append_event: Callable[[dict[str, Any], str, str, bool, dict[str, Any]], None],
    record_tool_call: Callable[..., dict[str, Any] | None],
) -> dict[str, Any]:
    budget = int(os.getenv("AI_CALLS_PER_JOB_MAX", "12"))
    used = int(job.get("agent_llm_calls", 0))
    actions = allowed_actions(job)
    if not actions:
        return {"status": "no_allowed_action", "steps": 0}

    max_steps = min(MAX_STEPS_PER_TRIGGER, len(actions))
    steps = 0
    provider_fallback_reason = ""
    chosen: dict[str, Any] | None = None

    for _ in range(max_steps):
        if used >= budget:
            append_event(job, "FALLBACK", "agent", False, {
                "trigger": trigger,
                "reason": "Per-job AI call budget reached.",
                "rationale": "Use the deterministic top-priority allowed action.",
            })
            chosen = actions[0]
            break

        tool_definitions = [
            {
                "name": action["name"],
                "description": TOOL_REGISTRY[action["name"]].rationale,
                "parameters": TOOL_REGISTRY[action["name"]].input_schema,
            }
            for action in actions
        ]
        state_summary = {
            "trigger": trigger,
            "status": job.get("status"),
            "outcome": job.get("outcome", ""),
            "remaining_seconds": int(job.get("remaining_safe_seconds", 0)),
            "untouched_confirmed": job.get("untouched_confirmed", False),
            "handling_history_confirmed": job.get("handling_history_confirmed", False),
            "dishes": job.get("approved_items", job.get("dishes", [])),
            "used_history": job.get("planner_history_summary", "cold start; neutral defaults"),
            "recipient_options": job.get("recipient_options_considered", []),
        }
        messages = [{
            "role": "user",
            "content": (
                "Choose exactly one action from the allowed function list. "
                "Deterministic gates remain authoritative. State: " + repr(state_summary)
            ),
        }]
        try:
            result = ai_router.chat(messages, tools=tool_definitions, batch_id=job.get("batch_id", ""))
            name, args = _extract_choice(result.content)
            if name not in {action["name"] for action in actions}:
                append_event(job, "POLICY_BLOCK", "agent", False, {
                    "trigger": trigger,
                    "chosen_action": name or "none",
                    "reason": "Model chose an action outside allowed_actions(state).",
                    "rationale": "Run deterministic fallback.",
                })
                provider_fallback_reason = "disallowed_action"
                chosen = actions[0]
            else:
                matched = next(action for action in actions if action["name"] == name)
                safe_args = dict(matched["params"])
                if isinstance(args, dict):
                    safe_args.update({key: value for key, value in args.items() if key in safe_args})
                chosen = {"name": name, "params": safe_args}
                append_event(job, "PLAN_STEP", "agent", False, {
                    "trigger": trigger,
                    "provider": result.provider,
                    "model": result.model,
                    "latency_ms": result.latency_ms,
                    "prompt_tokens": result.prompt_tokens,
                    "output_tokens": result.output_tokens,
                    "cached": result.cached,
                    "chosen_action": name,
                    "parameters": safe_args,
                    "rationale": "Allowed action selected by the model for this state.",
                    "used_history": job.get("planner_history_summary", "cold start; neutral defaults"),
                    "options_considered": job.get("recipient_options_considered", []),
                })
            used += 1
            job["agent_llm_calls"] = used
            job.setdefault("ai_calls", 0)
            job["ai_calls"] = int(job["ai_calls"] + 1)
            break
        except Exception as exc:
            append_event(job, "FALLBACK", "agent", False, {
                "trigger": trigger,
                "reason": str(exc),
                "rationale": "Provider failed; use the deterministic top-priority allowed action.",
            })
            provider_fallback_reason = str(exc)
            chosen = actions[0]
            break

    if chosen is None:
        return {"status": "no_step", "steps": steps}

    steps = 1
    record_tool_call(job, chosen["name"], chosen["params"], "Execute the gated, allowed agent-loop action.")
    append_event(job, "PLAN_STEP", "agent", chosen["name"] in {"send_heads_up", "send_offer", "request_compost_booking", "send_reminder"}, {
        "trigger": trigger,
        "chosen_action": chosen["name"],
        "parameters": chosen["params"],
        "fallback": bool(provider_fallback_reason),
        "rationale": "Deterministic fallback action." if provider_fallback_reason else "Approved allowed action.",
        "used_history": job.get("planner_history_summary", "cold start; neutral defaults"),
        "options_considered": job.get("recipient_options_considered", []),
    })
    return {"status": "completed", "steps": steps, "chosen_action": chosen["name"]}
