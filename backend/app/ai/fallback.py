from __future__ import annotations

from typing import Any

from .base import AIResult


class FallbackProvider:
    name = "fallback"

    def chat(self, messages: list[dict[str, str]], tools: list[dict[str, Any]] | None = None,
             json_schema: dict[str, Any] | None = None) -> AIResult:
        if tools:
            return AIResult({"tool_calls": []}, self.name, "deterministic", 0)
        return AIResult({"ok": True, "source": "deterministic-fallback"}, self.name, "deterministic", 0)

    def vision(self, images: list[dict[str, str]], prompt: str, schema: dict[str, Any]) -> AIResult:
        return AIResult({"observations": [], "unknown_items": [], "people_detected": False},
                        self.name, "deterministic", 0)

    def transcribe(self, audio: bytes, language: str = "en") -> AIResult:
        return AIResult({"text": "", "fallback": True}, self.name, "browser-or-typed", 0)
