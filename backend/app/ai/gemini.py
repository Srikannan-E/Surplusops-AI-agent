from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from .base import AIResult


def _gemini_schema(schema: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {}
    for key, value in schema.items():
        if key == "additionalProperties":
            continue
        if key == "type" and isinstance(value, str):
            normalized[key] = value.upper()
        elif key in {"properties", "items"}:
            if key == "properties" and isinstance(value, dict):
                normalized[key] = {name: _gemini_schema(child) for name, child in value.items()}
            elif key == "items" and isinstance(value, dict):
                normalized[key] = _gemini_schema(value)
            else:
                normalized[key] = value
        else:
            normalized[key] = value
    return normalized


class GeminiProvider:
    name = "gemini"

    def __init__(self) -> None:
        self.api_key = os.getenv("GEMINI_API_KEY", "")
        self.model = os.getenv("SURPLUSOPS_GEMINI_MODEL", "gemini-2.5-flash")
        self.timeout = float(os.getenv("GEMINI_TIMEOUT_SECONDS", "8"))

    def configured(self) -> bool:
        return bool(self.api_key)

    def _generate(self, parts: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None,
                  json_schema: dict[str, Any] | None = None) -> AIResult:
        if not self.api_key:
            raise RuntimeError("GEMINI_API_KEY is not configured")
        body: dict[str, Any] = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        if tools:
            body["tools"] = [{
                "functionDeclarations": [
                    {**tool, "parameters": _gemini_schema(tool["parameters"])}
                    for tool in tools
                ]
            }]
            body["toolConfig"] = {"functionCallingConfig": {"mode": "AUTO"}}
        if json_schema:
            body["generationConfig"]["responseSchema"] = _gemini_schema(json_schema)
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(self.model)}:generateContent?key={urllib.parse.quote(self.api_key)}"
        )
        request = urllib.request.Request(url, data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"}, method="POST")
        started = time.monotonic()
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    result = json.loads(response.read())
                break
            except urllib.error.HTTPError as exc:
                if exc.code not in {429, 500, 502, 503, 504} or attempt == 2:
                    raise
                time.sleep(0.5 * (2 ** attempt))
            except TimeoutError:
                raise
            except urllib.error.URLError as exc:
                if isinstance(exc.reason, TimeoutError) or attempt == 2:
                    raise
                time.sleep(0.5 * (2 ** attempt))
        latency = int((time.monotonic() - started) * 1000)
        candidate = (result.get("candidates") or [{}])[0]
        response_parts = ((candidate.get("content") or {}).get("parts") or [])
        call = next((part.get("functionCall") for part in response_parts if part.get("functionCall")), None)
        if call:
            content: Any = {"tool_calls": [{"function": {"name": call.get("name"), "arguments": call.get("args", {})}}]}
        else:
            text = "".join(part.get("text", "") for part in response_parts)
            try:
                content = json.loads(text) if text else {}
            except json.JSONDecodeError:
                content = text
        usage = result.get("usageMetadata") or {}
        return AIResult(content, self.name, self.model, latency,
                        int(usage.get("promptTokenCount", 0)), int(usage.get("candidatesTokenCount", 0)))

    def chat(self, messages: list[dict[str, str]], tools: list[dict[str, Any]] | None = None,
             json_schema: dict[str, Any] | None = None) -> AIResult:
        text = "\n\n".join(f"<{message['role']}>\n{message['content']}\n</{message['role']}>" for message in messages)
        return self._generate([{"text": text}], tools, json_schema)

    def vision(self, images: list[dict[str, str]], prompt: str, schema: dict[str, Any]) -> AIResult:
        parts: list[dict[str, Any]] = [{"text": prompt}]
        for image in images:
            parts.append({"inlineData": {"mimeType": image["mime_type"], "data": image["data"]}})
        return self._generate(parts, json_schema=schema)

    def transcribe(self, audio: bytes, language: str = "en") -> AIResult:
        raise RuntimeError("Gemini audio transcription is not configured")
