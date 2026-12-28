from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from threading import Lock
from typing import Any

from .base import AIResult


class NVIDIAProvider:
    name = "nvidia"

    def __init__(self) -> None:
        self.base_url = os.getenv("NVIDIA_API_BASE_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
        self.api_key = os.getenv("NVIDIA_API_KEY", "")
        self.chat_model = os.getenv("NVIDIA_CHAT_MODEL", "")
        self.vision_model = os.getenv("NVIDIA_VISION_MODEL", "")
        self.asr_model = os.getenv("NVIDIA_ASR_MODEL", "")
        self.timeout = float(os.getenv("NVIDIA_TIMEOUT_SECONDS", "15"))
        self.max_rpm = int(os.getenv("NVIDIA_MAX_RPM", "20"))
        self._timestamps: list[float] = []
        self._lock = Lock()

    def configured(self) -> bool:
        return bool(self.api_key and self.chat_model)

    def _wait_for_rate_limit(self) -> None:
        with self._lock:
            now = time.monotonic()
            self._timestamps = [stamp for stamp in self._timestamps if now - stamp < 60]
            if len(self._timestamps) >= max(1, self.max_rpm):
                return
            self._timestamps.append(now)

    def _post(self, payload: dict[str, Any]) -> tuple[dict[str, Any], int]:
        if not self.api_key:
            raise RuntimeError("NVIDIA_API_KEY is not configured")
        body = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=body,
            headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
            method="POST",
        )
        started = time.monotonic()
        last_error: Exception | None = None
        for attempt in range(4):
            self._wait_for_rate_limit()
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    return json.loads(response.read()), int((time.monotonic() - started) * 1000)
            except urllib.error.HTTPError as exc:
                last_error = exc
                if exc.code not in {429, 500, 502, 503, 504} or attempt == 3:
                    raise
                time.sleep(0.5 * (2 ** attempt))
            except TimeoutError:
                raise
            except urllib.error.URLError as exc:
                last_error = exc
                if isinstance(exc.reason, TimeoutError) or attempt == 3:
                    raise
                time.sleep(0.5 * (2 ** attempt))
        raise RuntimeError(str(last_error or "NVIDIA request failed"))

    def chat(
        self,
        messages: list[dict[str, str]],
        tools: list[dict[str, Any]] | None = None,
        json_schema: dict[str, Any] | None = None,
    ) -> AIResult:
        return self._chat_with_model(self.chat_model, messages, tools, json_schema)

    def _chat_with_model(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        json_schema: dict[str, Any] | None = None,
    ) -> AIResult:
        payload: dict[str, Any] = {"model": model, "messages": messages, "temperature": 0}
        if tools:
            payload["tools"] = [{"type": "function", "function": item} for item in tools]
            payload["tool_choice"] = "auto"
        if json_schema:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": "surplusops_response",
                    "strict": True,
                    "schema": json_schema,
                },
            }
        result, latency = self._post(payload)
        choices = result.get("choices") or []
        if not choices:
            raise RuntimeError("NVIDIA returned no choices")
        message = choices[0].get("message") or {}
        usage = result.get("usage") or {}
        content: Any = message.get("content")
        if message.get("tool_calls"):
            content = {"tool_calls": message["tool_calls"]}
        elif content:
            try:
                content = json.loads(content)
            except json.JSONDecodeError:
                pass
        return AIResult(content, self.name, model, latency,
                        int(usage.get("prompt_tokens", 0)), int(usage.get("completion_tokens", 0)))

    def vision(
        self,
        images: list[dict[str, str]],
        prompt: str,
        schema: dict[str, Any],
    ) -> AIResult:
        if not self.vision_model:
            raise RuntimeError("NVIDIA_VISION_MODEL is not configured")
        content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
        for image in images:
            content.append({"type": "image_url", "image_url": {"url": f"data:{image['mime_type']};base64,{image['data']}"}})
        return self._chat_with_model(
            self.vision_model,
            [{"role": "user", "content": content}],
            json_schema=schema,
        )

    def transcribe(self, audio: bytes, language: str = "en") -> AIResult:
        raise RuntimeError("NVIDIA Riva ASR is not implemented; configure browser transcription or add riva-gateway integration")
