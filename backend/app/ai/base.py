from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


@dataclass
class AIResult:
    content: Any
    provider: str
    model: str
    latency_ms: int
    prompt_tokens: int = 0
    output_tokens: int = 0
    cached: bool = False
    fallback_reason: str = ""


class AIProvider(Protocol):
    name: str

    def chat(
        self,
        messages: list[dict[str, str]],
        tools: list[dict[str, Any]] | None = None,
        json_schema: dict[str, Any] | None = None,
    ) -> AIResult:
        ...

    def vision(
        self,
        images: list[dict[str, str]],
        prompt: str,
        schema: dict[str, Any],
    ) -> AIResult:
        ...

    def transcribe(self, audio: bytes, language: str = "en") -> AIResult:
        ...
