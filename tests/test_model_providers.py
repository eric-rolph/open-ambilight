"""Exercise provider discovery and the exact transport without external accounts."""

from copy import deepcopy
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import model_providers as mp

SECRET = "session-mock-key"
ANSWER = {"cue": "41 gold"}
CHAT = {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(ANSWER)}}]}
PAYLOAD = {
    "model": "original",
    "messages": [
        {"role": "system", "content": "Score the song."},
        {"role": "user", "content": "Prior cue"},
        {"role": "assistant", "content": "Example"},
        {"role": "user", "content": "Save gold for the return."},
    ],
    "stream": False,
    "reasoning_effort": "none",
    "max_tokens": 503,
    "temperature": 0.4,
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "test_cue",
            "strict": True,
            "schema": {
                "type": "object",
                "required": ["cue"],
                "additionalProperties": False,
                "properties": {"cue": {"type": "string", "pattern": "^[0-9]{2} gold$"}},
            },
        },
    },
}


class Reply(io.BytesIO):
    def __init__(self, packet, status=200, chunked=False):
        raw = packet if isinstance(packet, bytes) else json.dumps(packet).encode()
        super().__init__(raw)
        self.status = status
        self.length = None if chunked else len(raw)


class TestProviders(unittest.TestCase):
    def setUp(self):
        self.local = self.enterContext(patch.object(mp, "HTTPConnection"))
        self.tls = self.enterContext(patch.object(mp, "HTTPSConnection"))
        self.enterContext(patch.dict(os.environ, clear=True))

    def test_catalog_has_no_materialized_credentials_and_never_contacts_a_service(self):
        os.environ["OPENROUTER_API_KEY"] = SECRET
        rows = {p["id"]: p for p in mp.providers()}
        self.assertEqual(
            set(rows),
            {
                "lmstudio",
                "ollama",
                "openai",
                "anthropic",
                "gemini",
                "openrouter",
                "mistral",
                "groq",
                "xai",
                "deepseek",
                "together",
            },
        )
        self.assertEqual({k for k, p in rows.items() if p["local"]}, {"ollama", "lmstudio"})
        self.assertTrue(rows["openrouter"]["configured"])
        self.assertFalse(rows["openai"]["configured"])
        self.assertNotIn(SECRET, json.dumps(rows))
        self.local.assert_not_called()
        self.tls.assert_not_called()

    def test_custom_catalog_accepts_only_process_owned_destinations_and_dedicated_keys(self):
        os.environ["OPEN_AMBILIGHT_CUSTOM_BASE_URL"] = "https://proxy.example:8443/sensitive-path/v1/"
        os.environ["OPEN_AMBILIGHT_PROVIDERS_JSON"] = json.dumps(
            [
                {"id": "lights", "name": "Lighting AI", "base": "http://127.0.0.1:9000/v1"},
                {"id": "remote", "name": "Another Studio", "base": "https://approved.example/api/v1"},
                {"id": "openai", "name": "Duplicate", "base": "https://unapproved.example/v1"},
                {
                    "id": "shadow",
                    "name": "Other",
                    "base": "https://unapproved.example/v1",
                    "env": "OPENAI_API_KEY",
                },
            ]
        )
        os.environ["OPENAI_API_KEY"] = "do-not-borrow"
        rows = {p["id"]: p for p in mp.providers()}
        self.assertNotIn("sensitive-path", json.dumps(rows))
        self.assertEqual(rows["custom"]["base"], "https://proxy.example:8443")
        self.assertEqual(rows["openai"]["base"], "https://api.openai.com/v1")
        self.assertTrue(rows["lights"]["local"])
        self.assertFalse(rows["remote"]["configured"])
        self.assertNotIn("shadow", rows)
        with self.assertRaises(mp.ProviderError):
            mp.models("custom")
        self.tls.assert_not_called()
        self.tls.return_value.getresponse.return_value = Reply({"data": [{"id": "studio-lights"}]})
        self.assertEqual(mp.models("custom", SECRET), ["studio-lights"])
        self.assertEqual(self.tls.call_args.args, ("proxy.example", 8443))
        self.assertEqual(self.tls.return_value.request.call_args.args[1], "/sensitive-path/v1/models")

    def test_untrusted_endpoints_invalid_keys_models_and_budgets_do_not_connect(self):
        for value in (
            "https://user:secret@studio.example",
            "http://plain.example",
            "http://127.0.0.1.evil.example/v1",
            "file:///C:/file",
            "https://localhost:65536",
            "http://127.0.0.1:0",
            "https://approved.example/../path",
            "https://foo.example?#secret",
        ):
            os.environ["OPEN_AMBILIGHT_CUSTOM_BASE_URL"] = value
            self.assertNotIn("custom", [p["id"] for p in mp.providers()])
        for call in (
            lambda: mp.models("https://evil.example", SECRET),
            lambda: mp.models("openai", "a\nAuthorization: b"),
            lambda: mp.models("openai", SECRET, float("nan")),
            lambda: mp.complete("lmstudio", "x\nfoo", PAYLOAD),
            lambda: mp.complete("openrouter", "chat", PAYLOAD),
        ):
            with self.assertRaises(mp.ProviderError):
                call()
        self.local.assert_not_called()
        self.tls.assert_not_called()

    def test_models_refresh_each_time_and_only_return_validated_ids(self):
        os.environ["OPENROUTER_API_KEY"] = "env-mock-key"
        self.tls.return_value.getresponse.side_effect = [
            Reply(
                {
                    "data": [
                        {"id": "z/a:free"},
                        {"id": "a/test"},
                        {"id": "z/a:free"},
                        {"id": "<img>"},
                        {"id": "hidden", "type": "embedding"},
                        None,
                        {"id": "image", "architecture": {"output_modalities": ["image"]}},
                        {"id": SECRET},
                        {"id": "a" * 257},
                    ]
                }
            ),
            Reply({"data": [{"id": "new/release-1.1"}]}),
        ]
        self.assertEqual(mp.models("openrouter", SECRET), ["a/test", "z/a:free"])
        self.assertEqual(mp.models("openrouter"), ["new/release-1.1"])
        first, second = self.tls.return_value.request.call_args_list
        self.assertEqual(first.args[:3], ("GET", "/api/v1/models", None))
        self.assertEqual(first.args[3]["Authorization"], "Bearer " + SECRET)
        self.assertEqual(second.args[3]["Authorization"], "Bearer env-mock-key")

    def test_anthropic_pagination_and_native_completion(self):
        self.tls.return_value.getresponse.side_effect = [
            Reply({"data": [{"id": "claude-z"}], "last_id": "a /+", "has_more": True}),
            Reply({"data": [{"id": "claude-a"}], "has_more": False}),
            Reply(
                {
                    "stop_reason": "end_turn",
                    "content": [
                        {"type": "thinking", "thinking": "skip"},
                        {"type": "text", "text": json.dumps(ANSWER)},
                    ],
                }
            ),
        ]
        self.assertEqual(mp.models("anthropic", SECRET), ["claude-a", "claude-z"])
        self.assertEqual(mp.complete("anthropic", "claude-a", PAYLOAD, SECRET), ANSWER)
        listing, more, post = self.tls.return_value.request.call_args_list
        self.assertIn("after_id=a+%2F%2B", more.args[1])
        self.assertEqual(listing.args[3]["x-api-key"], SECRET)
        self.assertEqual(post.args[:2], ("POST", "/v1/messages"))
        self.assertEqual(post.args[3]["anthropic-version"], "2023-06-01")
        body = json.loads(post.args[2])
        self.assertEqual(body["messages"], PAYLOAD["messages"][1:])
        self.assertIn("Score the song.", body["system"])
        self.assertIn("^[0-9]{2} gold$", body["system"])
        self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
        self.assertNotIn("Authorization", post.args[3])

    def test_gemini_uses_native_model_listing_with_next_page_and_bearer_chat(self):
        self.tls.return_value.getresponse.side_effect = [
            Reply(
                {
                    "models": [{"name": "models/vector", "supportedGenerationMethods": ["embedContent"]}],
                    "nextPageToken": "cursor+",
                }
            ),
            Reply(
                {
                    "models": [
                        {"name": "models/gemini-flash", "supportedGenerationMethods": ["generateContent"]}
                    ]
                }
            ),
            Reply(CHAT),
        ]
        self.assertEqual(mp.models("gemini", SECRET), ["gemini-flash"])
        self.assertEqual(mp.complete("gemini", "gemini-flash", PAYLOAD, SECRET), ANSWER)
        first, second, post = self.tls.return_value.request.call_args_list
        self.assertEqual(first.args[3]["x-goog-api-key"], SECRET)
        self.assertNotIn(SECRET, first.args[1])
        self.assertIn("pageToken=cursor%2B", second.args[1])
        self.assertEqual(post.args[1], "/v1beta/openai/chat/completions")
        self.assertEqual(post.args[3]["Authorization"], "Bearer " + SECRET)

    def test_lm_studio_preserves_decoder_schema_and_caller_payload(self):
        self.local.return_value.getresponse.return_value = Reply(CHAT)
        original = deepcopy(PAYLOAD)
        self.assertEqual(mp.complete("lmstudio", "local-v2", PAYLOAD), ANSWER)
        self.assertEqual(self.local.call_args.args, ("127.0.0.1", 1234))
        post = self.local.return_value.request.call_args.args
        self.assertNotIn("Authorization", post[3])
        self.assertEqual(json.loads(post[2]), {**original, "model": "local-v2"})
        self.assertEqual(PAYLOAD, original)
        self.tls.assert_not_called()

    def test_ollama_rechecks_local_models_before_sending_any_brief(self):
        tags = {
            "models": [
                {"name": "light:latest"},
                {"name": "light:cloud"},
                {"name": "light:12b-cloud"},
                {"name": "alias", "remote_host": "a"},
                {"name": "alias2", "remote_model": "b"},
            ]
        }
        self.local.return_value.getresponse.side_effect = [Reply(tags) for _ in range(5)] + [Reply(CHAT)]
        self.assertEqual(mp.models("ollama"), ["light:latest"])
        for model in ("light:cloud", "alias", "unlisted"):
            with self.assertRaises(mp.ProviderError):
                mp.complete("ollama", model, PAYLOAD)
        self.assertEqual(mp.complete("ollama", "light:latest", PAYLOAD), ANSWER)
        self.assertEqual(self.local.call_args.args, ("127.0.0.1", 11434))
        calls = self.local.return_value.request.call_args_list
        self.assertTrue(all(c.args[:3] == ("GET", "/api/tags", None) for c in calls[:-1]))
        self.assertEqual(calls[-1].args[:2], ("POST", "/v1/chat/completions"))
        self.tls.assert_not_called()

    def test_compatible_providers_accept_array_and_list_responses_and_do_not_mutate_fallback_payload(self):
        original = deepcopy(PAYLOAD)
        for provider in ("openrouter", "openai", "mistral", "groq", "xai", "deepseek", "together"):
            with self.subTest(provider=provider):
                self.tls.return_value.getresponse.side_effect = [Reply([{"id": "studio"}]), Reply(CHAT)]
                self.assertEqual(mp.models(provider, SECRET), ["studio"])
                self.assertEqual(mp.complete(provider, "studio", PAYLOAD, SECRET), ANSWER)
                post = self.tls.return_value.request.call_args.args
                self.assertTrue(post[1].endswith("/chat/completions"))
                self.assertNotIn(SECRET, post[1])
                self.assertNotIn(SECRET.encode(), post[2])
                body = json.loads(post[2])
                self.assertIn("^[0-9]{2} gold$", body["messages"][0]["content"])
                self.assertEqual(body["model"], "studio")
                self.assertNotIn("reasoning_effort", body)
                self.assertIn("max_completion_tokens" if provider == "openai" else "max_tokens", body)
                self.assertEqual(PAYLOAD, original)

    def test_http_errors_do_not_redirect_retry_or_leak_remote_content(self):
        for status in (301, 307, 401, 429, 500):
            self.tls.reset_mock()
            self.tls.return_value.getresponse.return_value = Reply({"error": SECRET}, status)
            with self.assertRaises(mp.ProviderError) as error:
                mp.models("openai", SECRET)
            self.assertIn(str(status), str(error.exception))
            self.assertNotIn(SECRET, str(error.exception))
            self.tls.return_value.request.assert_called_once()
            self.tls.return_value.close.assert_called_once()

    def test_bad_or_truncated_answers_and_service_exceptions(self):
        for reply in (
            {"choices": [{"finish_reason": "length"}]},
            {"choices": [{"message": {"content": "[]"}}]},
            {"choices": [{"message": {"refusal": SECRET}}]},
            {"choices": [{"message": {"content": "not json"}}]},
            b"\xff",
            b"[]",
            b"{}",
        ):
            self.tls.return_value.getresponse.return_value = Reply(reply)
            with self.assertRaises(mp.ProviderError):
                mp.complete("openai", "test", PAYLOAD, SECRET)
        for problem in (TimeoutError(SECRET), OSError(SECRET)):
            self.tls.return_value.getresponse.side_effect = problem
            with self.assertRaises(mp.ProviderError) as error:
                mp.models("openai", SECRET)
            self.assertNotIn(SECRET, str(error.exception))

    def test_duplicate_keys_nonfinite_numbers_secret_echoes_and_truncated_transfers_fail(self):
        for content in (
            '{"cue":"gold","cue":"black"}',
            '{"cue":NaN}',
            '{"cue":1e999}',
            '{"cue":"\\udfff"}',
            json.dumps({"cue": SECRET}),
        ):
            self.tls.return_value.getresponse.return_value = Reply(
                {"choices": [{"message": {"content": content}}]}
            )
            with self.assertRaises(mp.ProviderError) as failure:
                mp.complete("openai", "test", PAYLOAD, SECRET)
            self.assertNotIn(SECRET, str(failure.exception))
        wrapped = b'{"choices":[],' + json.dumps(CHAT).encode()[1:]
        self.tls.return_value.getresponse.return_value = Reply(wrapped)
        with self.assertRaisesRegex(mp.ProviderError, "unreadable JSON"):
            mp.complete("openai", "test", PAYLOAD, SECRET)
        response = Reply(CHAT)
        response.length += 1
        self.tls.return_value.getresponse.return_value = response
        with self.assertRaisesRegex(mp.ProviderError, "cut short"):
            mp.complete("openai", "test", PAYLOAD, SECRET)

    def test_pagination_obeys_one_time_budget(self):
        self.tls.return_value.getresponse.return_value = Reply(
            {"data": [{"id": "claude-z"}], "last_id": "a", "has_more": True}
        )
        with patch.object(mp.time, "monotonic", side_effect=[0, 0, 0, 0, 0, 0, 3]):
            with self.assertRaisesRegex(mp.ProviderError, "timed out"):
                mp.models("anthropic", SECRET, timeout=2)
        self.tls.return_value.request.assert_called_once()

    def test_response_and_pagination_bounds(self):
        for chunked in (True, False):
            self.local.return_value.getresponse.return_value = Reply(
                b"x" * (mp._MAX_REPLY + 1), chunked=chunked
            )
            with self.assertRaisesRegex(mp.ProviderError, "size limit"):
                mp.complete("lmstudio", "tiny", PAYLOAD)
        packet = {"data": [], "has_more": True, "last_id": "repeated"}
        self.tls.return_value.getresponse.side_effect = [Reply(packet), Reply(packet)]
        with self.assertRaisesRegex(mp.ProviderError, "invalid model page"):
            mp.models("anthropic", SECRET)


if __name__ == "__main__":
    unittest.main()
