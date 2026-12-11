from __future__ import annotations

import hashlib
import json
import os
import urllib.error
from typing import Any

from app.domain.storage import get_ai_cache, initialize_storage, save_ai_cache, save_ai_call

from .base import AIProvider, AIResult
from .fallback import FallbackProvider
from .gemini import GeminiProvider
from .nvidia import NVIDIAProvider


class AIRouter:
    def __init__(self) -> None:
        self.nvidia = NVIDIAProvider()
        self.gemini = GeminiProvider()
        self.fallback = FallbackProvider()
        self.order = [item.strip().lower() for item in os.getenv("AI_PROVIDER_ORDER", "nvidia,gemini,fallback").split(",") if item.strip()]
        self.cache_enabled = os.getenv("AI_CACHE_ENABLED", "true").lower() in {"1", "true", "yes", "on"}
        self.last_latency_ms = 0
        self.last_provider = "fallback"
        self.last_model = "deterministic"

    def _providers(self) -> dict[str, AIProvider]:
        return {"nvidia": self.nvidia, "gemini": self.gemini, "fallback": self.fallback}

    def _cache_key(self, capability: str, payload: Any) -> str:
        provider_state = {
            "order": self.order,
            "nvidia_configured": self.nvidia.configured(),
            "nvidia_chat_model": self.nvidia.chat_model,
            "nvidia_vision_model": self.nvidia.vision_model,
            "gemini_configured": self.gemini.configured(),
            "gemini_model": self.gemini.model,
        }
        encoded = json.dumps(
            {"capability": capability, "providers": provider_state, "payload": payload},
            sort_keys=True,
            default=str,
        ).encode("utf-8")
        return hashlib.sha256(b"ai-cache-v2:" + encoded).hexdigest()

    def _valid_for_schema(self, content: Any, schema: dict[str, Any] | None) -> bool:
        if not schema:
            return True
        if not isinstance(content, dict):
            return False
        for key in schema.get("required", []):
            if key not in content:
                return False
        return True

    @staticmethod
    def _failure_summary(provider: str, error: Exception) -> str:
        if isinstance(error, urllib.error.HTTPError):
            return f"{provider}: HTTP {error.code}"
        if isinstance(error, TimeoutError):
            return f"{provider}: request timed out"
        if isinstance(error, urllib.error.URLError):
            return f"{provider}: network connection failed"
        if isinstance(error, ValueError):
            return f"{provider}: response validation failed"
        return f"{provider}: {type(error).__name__}"

    def _call(self, capability: str, payload: Any, caller, batch_id: str = "") -> AIResult:
        initialize_storage()
        cache_key = self._cache_key(capability, payload)
        if self.cache_enabled:
            cached = get_ai_cache(cache_key)
            if cached is not None:
                result = AIResult(cached, "cache", "cached", 0, cached=cached is not None)
                save_ai_call(batch_id=batch_id or "", provider="cache", model="cached",
                             capability=capability, latency_ms=0, prompt_tokens=0,
                             output_tokens=0, cached=True, fallback_reason="")
                self.last_latency_ms = 0
                self.last_provider = "cache"
                self.last_model = "cached"
                return result

        providers = self._providers()
        failures: list[str] = []
        for name in self.order:
            provider = providers.get(name)
            if provider is None:
                continue
            if name in {"nvidia", "gemini"} and not getattr(provider, "configured", lambda: True)():
                failures.append(f"{name}: not configured")
                continue
            try:
                result = caller(provider)
                if result.provider == "fallback":
                    result.fallback_reason = "; ".join(failures)
                if self.cache_enabled and result.provider != "fallback":
                    save_ai_cache(cache_key, result.content if isinstance(result.content, dict) else {"value": result.content})
                save_ai_call(batch_id=batch_id or "", provider=result.provider, model=result.model,
                             capability=capability, latency_ms=result.latency_ms,
                             prompt_tokens=result.prompt_tokens, output_tokens=result.output_tokens,
                             cached=False, fallback_reason="; ".join(failures))
                self.last_latency_ms = result.latency_ms
                self.last_provider = result.provider
                self.last_model = result.model
                return result
            except Exception as exc:
                failures.append(self._failure_summary(name, exc))
        fallback = self.fallback
        try:
            result = caller(fallback)
        except Exception:
            result = AIResult({"ok": True, "source": "deterministic-fallback"}, "fallback", "deterministic", 0)
        result.fallback_reason = "; ".join(failures)
        save_ai_call(batch_id=batch_id or "", provider="fallback", model="deterministic",
                     capability=capability, latency_ms=0, prompt_tokens=0,
                     output_tokens=0, cached=False, fallback_reason="; ".join(failures))
        self.last_latency_ms = 0
        self.last_provider = "fallback"
        self.last_model = "deterministic"
        return result

    def chat(self, messages: list[dict[str, str]], tools: list[dict[str, Any]] | None = None,
             json_schema: dict[str, Any] | None = None, batch_id: str = "") -> AIResult:
        def caller(provider: AIProvider) -> AIResult:
            result = provider.chat(messages, tools, json_schema)
            if json_schema and not self._valid_for_schema(result.content, json_schema):
                repair_messages = messages + [{"role": "system", "content": "Return valid JSON matching the required schema. Previous output was invalid."}]
                repaired = provider.chat(repair_messages, tools, json_schema)
                if not self._valid_for_schema(repaired.content, json_schema):
                    raise ValueError("Provider output failed schema validation after repair")
                return repaired
            return result
        return self._call("chat", {"messages": messages, "tools": tools, "json_schema": json_schema}, caller, batch_id)

    def vision(self, images: list[dict[str, str]], prompt: str, schema: dict[str, Any], batch_id: str = "") -> AIResult:
        return self._call("vision", {"image_count": len(images), "prompt": prompt, "schema": schema,
                                      "images": [{"mime_type": i["mime_type"], "data_sha256": hashlib.sha256(i["data"].encode()).hexdigest()} for i in images]},
                          lambda provider: provider.vision(images, prompt, schema), batch_id)

    def transcribe(self, audio: bytes, language: str = "en", batch_id: str = "") -> AIResult:
        return self._call("transcribe", {"audio_sha256": hashlib.sha256(audio).hexdigest(), "language": language},
                          lambda provider: provider.transcribe(audio, language), batch_id)

    def health(self) -> dict[str, Any]:
        return {
            "status": "live" if self.last_provider in {"nvidia", "gemini"} else "fallback",
            "provider": self.last_provider,
            "provider_order": self.order,
            "configured_models": {
                "nvidia_chat": self.nvidia.chat_model if self.nvidia.api_key else None,
                "nvidia_vision": self.nvidia.vision_model if self.nvidia.api_key else None,
                "gemini": self.gemini.model if self.gemini.api_key else None,
            },
            "last_latency_ms": self.last_latency_ms,
            "last_model": self.last_model,
            "cache_enabled": self.cache_enabled,
            "nvidia_rate_limit_rpm": self.nvidia.max_rpm,
        }


ai_router = AIRouter()
