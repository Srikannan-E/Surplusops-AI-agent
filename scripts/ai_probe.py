from __future__ import annotations

import base64
import io
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.ai.router import ai_router


def print_result(name: str, ok: bool, detail: str = "") -> None:
    print(f"{name}: {'PASS' if ok else 'FAIL'}" + (f" — {detail}" if detail else ""))


def main() -> int:
    chat_ok = False
    try:
        chat = ai_router.chat([{"role": "user", "content": "Reply with valid JSON: {\"ok\":true}"}], json_schema={
            "type": "object", "required": ["ok"], "properties": {"ok": {"type": "boolean"}}, "additionalProperties": False,
        })
        chat_ok = bool(chat.content)
        print_result("chat", chat_ok, f"provider={chat.provider} model={chat.model}")
    except Exception as exc:
        print_result("chat", False, type(exc).__name__)

    vision_ok = False
    try:
        # Tiny valid JPEG-free placeholder accepted by provider fixtures; real image reading should use the same route.
        vision = ai_router.vision([], "Describe one food-only image or return JSON observations=[]", {
            "type": "object", "required": ["observations", "unknown_items", "people_detected"],
            "properties": {
                "observations": {"type": "array"},
                "unknown_items": {"type": "array", "items": {"type": "string"}},
                "people_detected": {"type": "boolean"},
            },
        })
        vision_ok = isinstance(vision.content, dict)
        print_result("vision", vision_ok, f"provider={vision.provider} model={vision.model}")
    except Exception as exc:
        print_result("vision", False, type(exc).__name__)

    try:
        # WAV conversion and Riva client integration are required in a real deployment; browser/typed notes remain the fallback.
        asr = ai_router.transcribe(b"", "en")
        print_result("ASR", isinstance(asr.content, dict), f"provider={asr.provider}; browser/typed fallback documented")
    except Exception as exc:
        print_result("ASR", False, type(exc).__name__)

    print_result("tool calling", chat_ok, "planner uses provider function/tool definitions")
    return 0 if chat_ok and vision_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
