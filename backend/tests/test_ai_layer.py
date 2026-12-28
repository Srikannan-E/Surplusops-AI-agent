import unittest
import urllib.error
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from app.ai.agent_loop import allowed_actions, run_agent_loop
from app.ai.base import AIResult
from app.ai.gemini import GeminiProvider
from app.ai.nvidia import NVIDIAProvider
from app.ai.router import AIRouter
from app.domain import storage


class AgentLoopTests(unittest.TestCase):
    def setUp(self):
        self.job = {
            "batch_id": "DEMO-TEST-AI",
            "status": "CONFIRMED",
            "remaining_safe_seconds": 3600,
            "untouched_confirmed": True,
            "handling_history_confirmed": True,
            "approved_items": ["Vegetable biryani"],
            "dishes": ["Vegetable biryani"],
            "estimated_weight_kg": 24,
            "agent_llm_calls": 0,
        }

    def test_disallowed_model_action_falls_back_and_logs_policy_block(self):
        events = []
        calls = []
        with patch("app.ai.agent_loop.ai_router.chat", return_value=AIResult(
            {"name": "delete_event", "args": {}}, "nvidia", "test-model", 5,
        )):
            result = run_agent_loop(
                self.job,
                "test_trigger",
                append_event=lambda job, event, actor, simulated, payload: events.append((event, payload)),
                record_tool_call=lambda job, name, inputs, rationale: calls.append(name),
            )
        self.assertEqual(result["status"], "completed")
        self.assertIn("delete_event", str(events))
        self.assertTrue(any(event == "POLICY_BLOCK" for event, _ in events))
        self.assertTrue(calls)

    def test_budget_cap_uses_deterministic_fallback(self):
        self.job["agent_llm_calls"] = 999
        events = []
        calls = []
        with patch("app.ai.agent_loop.ai_router.chat") as chat:
            result = run_agent_loop(
                self.job,
                "test_trigger",
                append_event=lambda job, event, actor, simulated, payload: events.append((event, payload)),
                record_tool_call=lambda job, name, inputs, rationale: calls.append(name),
            )
        chat.assert_not_called()
        self.assertTrue(any(event == "FALLBACK" for event, _ in events))
        self.assertTrue(calls)

    def test_allowed_actions_never_include_disallowed_state_actions(self):
        draft = {"status": "DRAFT", "heads_up_sent": False, "remaining_safe_seconds": 3600}
        names = {action["name"] for action in allowed_actions(draft)}
        self.assertIn("send_heads_up", names)
        self.assertNotIn("send_offer", names)


class AIRouterTests(unittest.TestCase):
    def test_cache_hit_returns_identical_content(self):
        router = AIRouter()
        router.cache_enabled = True
        calls = {"count": 0}

        def caller(provider):
            calls["count"] += 1
            return AIResult({"items": ["Vegetable biryani"]}, "gemini", "test-model", 4)

        with TemporaryDirectory() as directory, patch.object(
            storage, "DB_PATH", Path(directory) / "cache.sqlite3"
        ):
            first = router._call("chat", {"prompt": "same"}, caller, "DEMO-CACHE")
            second = router._call("chat", {"prompt": "same"}, caller, "DEMO-CACHE")
        self.assertEqual(first.content, second.content)
        self.assertEqual(first.content, {"items": ["Vegetable biryani"]})

    def test_gemini_retries_transient_503(self):
        provider = GeminiProvider()
        provider.api_key = "test-key"
        provider.timeout = 1
        response = MagicMock()
        response.__enter__.return_value.read.return_value = (
            b'{"candidates":[{"content":{"parts":[{"text":"{\\"items\\":[{\\"name\\":\\"Biryani\\"}]}"}]}}]}'
        )
        transient = urllib.error.HTTPError("https://example.test", 503, "unavailable", {}, None)
        with patch("app.ai.gemini.urllib.request.urlopen", side_effect=[transient, response]) as request, \
             patch("app.ai.gemini.time.sleep"):
            result = provider._generate([{"text": "menu prompt"}], json_schema={"type": "object"})
        self.assertEqual(request.call_count, 2)
        self.assertEqual(result.content["items"][0]["name"], "Biryani")

    def test_gemini_does_not_retry_timed_out_requests(self):
        provider = GeminiProvider()
        provider.api_key = "test-key"
        with patch("app.ai.gemini.urllib.request.urlopen", side_effect=TimeoutError("timeout")) as request:
            with self.assertRaises(TimeoutError):
                provider._generate([{"text": "menu prompt"}])
        self.assertEqual(request.call_count, 1)

    def test_nvidia_does_not_retry_timed_out_requests(self):
        provider = NVIDIAProvider()
        provider.api_key = "test-key"
        provider.timeout = 1
        with patch("app.ai.nvidia.urllib.request.urlopen", side_effect=TimeoutError("timeout")) as request:
            with self.assertRaises(TimeoutError):
                provider._post({"model": "test-model"})
        self.assertEqual(request.call_count, 1)

    def test_http_failure_summary_does_not_include_request_url(self):
        router = AIRouter()
        error = urllib.error.HTTPError(
            "https://example.test/generate?key=do-not-show", 503, "unavailable", {}, None
        )
        summary = router._failure_summary("gemini", error)
        self.assertEqual(summary, "gemini: HTTP 503")
        self.assertNotIn("do-not-show", summary)

    def test_cache_key_changes_when_provider_configuration_changes(self):
        router = AIRouter()
        payload = {"image": "same-image"}
        with patch.object(router.nvidia, "configured", return_value=False):
            without_provider = router._cache_key("vision", payload)
        with patch.object(router.nvidia, "configured", return_value=True):
            with_provider = router._cache_key("vision", payload)
        self.assertNotEqual(without_provider, with_provider)

    def test_fallback_result_is_not_saved_as_provider_cache(self):
        router = AIRouter()
        router.order = ["fallback"]
        router.cache_enabled = True
        with patch("app.ai.router.initialize_storage"), \
             patch("app.ai.router.get_ai_cache", return_value=None), \
             patch("app.ai.router.save_ai_cache") as save_cache, \
             patch("app.ai.router.save_ai_call"):
            result = router._call(
                "vision",
                {"image": "test"},
                lambda provider: provider.vision([], "prompt", {}),
                "DEMO-FALLBACK-CACHE",
            )
        self.assertEqual(result.provider, "fallback")
        save_cache.assert_not_called()


if __name__ == "__main__":
    unittest.main()
