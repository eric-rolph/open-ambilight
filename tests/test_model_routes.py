"""Exercise per-tab routes and the launcher HTTP parser without binding a port."""

import io
import json
import os
from pathlib import Path
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
import model_routes as routes

KEY = "session-test-secret"
ENV_KEY = "environment-test-secret"
LOCAL = {"provider": "lmstudio", "model": "local-show-model"}
CLOUD = {"provider": "openrouter", "model": "studio/festival-v1", "key": KEY}
REQUEST = {
    "track": "Tidal Switch",
    "style": "festival",
    "brief": "Icy entrance and a warm finish.",
    "bpm": 128,
    "live": False,
    "variation": 1,
    "roles": ["wings", "truss"],
    "moments": [],
}
SCORE = {
    "title": "Canyon at dusk",
    "story": "Cool lines give way to a final amber sweep.",
    "intro": "Dawn Ice 00AABB FFEEDD 2367F1 wash wings 25 05",
    "groove": "Valley Pulse 123AB5 89F310 A7B35E pulse truss 45 10",
    "build": "Rising Waves 37DAC5 8A3410 A7C35E sweep wings 82 16",
    "suspense": "Polar Night 1000A3 3357FF 1CA709 wash truss 05 03",
    "drop": "Copper Sun FA8904 C31B83 0F3ACC impact wings 99 18",
    "breakdown": "Quiet Water 07A807 21E5FF 0088F2 mirror truss 32 04",
    "finale": "Amber Fire EFA104 304EFF 41F45C fan wings 100 24",
    "outro": "Soft Landing F88931 25380C 49285E wash truss 12 06",
}
ARC = {
    "task": "arc",
    "style": "festival",
    "bpm": 128,
    "duration": 4,
    "brief": "Cue 1 glacier strike level 96 motion 85 width 72.",
    "cues": [
        {
            "n": 1,
            "start": 0,
            "end": 4,
            "section": "drop",
            "locked": False,
            "energy": 90,
            "bass": 98,
            "air": 30,
            "attacks": 48,
            "tone": 40,
            "rise": 7,
            "level": 60,
            "motion": 56,
            "width": 70,
            "palette": "moon",
            "shape": "steady",
        }
    ],
    "targets": [1],
}
ACCENT = {
    "c1": "96 85 72 glacier strike bass",
    "title": "Cyan Burst",
    "story": "A cold wash breaks into blue.",
}


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, clear=True))
        for module, transport in (
            (ai, "HTTPConnection"),
            (routes.api, "HTTPConnection"),
            (routes.api, "HTTPSConnection"),
        ):
            self.enterContext(
                patch.object(
                    module, transport, side_effect=AssertionError("No network")
                )
            )
        self.book = routes.RouteBook()
        self.server = SimpleNamespace(
            routes=self.book,
            provider_error=routes.api.ProviderError,
            generating=threading.Lock(),
            detail_gate=threading.Lock(),
        )
        self.default = self.enterContext(
            patch.object(ai, "_complete", return_value=SCORE)
        )
        self.generate = self.enterContext(
            patch.object(routes.api, "complete", return_value=SCORE)
        )

    def http(
        self,
        path,
        data,
        *,
        status=200,
        origin=ai.ORIGIN,
        host="127.0.0.1:5193",
        marker="director",
        extra=(),
        method="POST",
    ):
        # Use the real HTTP parser. Intercept both the input stream and writes.
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        fields = [
            f"{method} {path} HTTP/1.1",
            f"Host: {host}",
            f"Origin: {origin}",
            f"Content-Length: {len(body)}",
            "Content-Type: application/json",
            *extra,
        ]
        if marker:
            fields.append(f"X-Studio-Input: {marker}")
        client = MagicMock()
        client.makefile.return_value = io.BytesIO(
            ("\r\n".join(fields) + "\r\n\r\n").encode() + body
        )
        ai.DirectorHandler(client, ("127.0.0.1", 1), self.server)
        response = b"".join(call.args[0] for call in client.sendall.call_args_list)
        headers, body = response.split(b"\r\n\r\n", 1)
        self.assertNotIn(KEY.encode(), response)
        self.assertNotIn(ENV_KEY.encode(), response)
        self.assertEqual(int(headers.split()[1]), status, response[:256])
        self.assertIn(b"Cache-Control: no-store", headers)
        if origin != ai.ORIGIN:
            self.assertNotIn(b"Access-Control-Allow-Origin", headers)
        if status == 204:
            self.assertIn(
                b"Access-Control-Allow-Origin: " + ai.ORIGIN.encode(), headers
            )
            self.assertIn(b"Content-Type, X-Studio-Input", headers)
        return json.loads(body) if body else None

    def select(self, *choices, allow=False, **options):
        return self.http(
            "/api/models",
            {
                "action": "select",
                "allowCloud": allow,
                "choices": list(choices),
                **options,
            },
        )

    def routed(self, session, data=REQUEST, **options):
        return self.http(
            "/api/routed", {"route": session["route"], "input": data}, **options
        )

    def test_local_default_is_independent_of_named_tab_routes(self):
        first = self.select(CLOUD, allow=True)
        second = self.select(LOCAL)
        self.assertNotEqual(first["route"], second["route"])
        self.assertNotIn(KEY, repr(self.book.sessions))
        for deep, model in ((False, ai.MODEL), (True, ai.DETAILED_MODEL)):
            result = self.http("/api/direct", dict(REQUEST, deep=deep))
            self.assertEqual(result["model"], model)
            self.assertEqual(self.default.call_args.args[0]["model"], model)
        self.generate.assert_not_called()
        for session, provider, key in ((first, CLOUD, KEY), (second, LOCAL, "")):
            with self.subTest(provider=provider["provider"]):
                reply = self.routed(session, dict(REQUEST, deep=True))
                self.assertFalse(reply["fallback"])
                self.assertEqual(reply["used"], session["choices"][0])
                self.assertEqual(reply["result"]["model"], provider["model"])
                self.assertEqual(
                    [x["scene"] for x in reply["result"]["looks"]], ai.SCENES
                )
                chosen, model, payload, secret = self.generate.call_args.args
                self.assertEqual(
                    (chosen, model, secret),
                    (provider["provider"], provider["model"], key),
                )
                self.assertEqual(payload["model"], model)
                self.assertNotIn(KEY, json.dumps(payload))
        self.assertEqual(self.default.call_count, 2)

    def test_cloud_requires_explicit_consent_even_for_discovery_fallback_and_saved_key_reuse(
        self,
    ):
        os.environ["OPENROUTER_API_KEY"] = ENV_KEY
        catalog = self.http("/api/models", {"action": "catalog"})["providers"]
        self.assertTrue(
            next(p["configured"] for p in catalog if p["id"] == "openrouter")
        )
        env_choice = {"provider": "openrouter", "model": "festival"}
        saved = self.select(CLOUD, allow=True)
        with patch.object(routes.api, "models") as scan:
            for allow in (False, 1, "true", None):
                for action, choices in (
                    ("discover", [CLOUD]),
                    ("select", [env_choice]),
                    ("select", [LOCAL, CLOUD]),
                    ("discover", [dict(env_choice, reuse=0)]),
                ):
                    self.http(
                        "/api/models",
                        {
                            "action": action,
                            "choices": choices,
                            "allowCloud": allow,
                            "route": saved["route"],
                        },
                        status=400,
                    )
            scan.assert_not_called()
        self.generate.assert_not_called()
        self.assertEqual(len(self.book.sessions), 1)

    def test_refreshes_catalog_with_session_key_without_echoing_it_or_changing_route(
        self,
    ):
        os.environ["OPENROUTER_API_KEY"] = ENV_KEY
        session = self.select(CLOUD, allow=True)
        action = {
            "action": "discover",
            "route": session["route"],
            "allowCloud": True,
            "choices": [{"provider": "openrouter", "reuse": 0}],
        }
        with patch.object(
            routes.api,
            "_request",
            side_effect=[
                {"data": [{"id": "show/v1"}, {"id": KEY}]},
                {"data": [{"id": "show/v2"}]},
                routes.api.ProviderError("Refresh failed."),
            ],
        ) as request:
            for version in ("show/v1", "show/v2"):
                self.assertEqual(
                    self.http("/api/models", action), {"models": [version]}
                )
                self.assertEqual(request.call_args.args[1], KEY)
                self.assertEqual(len(request.call_args.args), 4)  # no project body
            self.assertEqual(
                self.http("/api/models", action, status=400),
                {"error": "Refresh failed."},
            )
        self.generate.assert_not_called()
        self.assertEqual(list(self.book.sessions), [session["route"]])

    def test_invalid_choice_or_cross_provider_reuse_cannot_replace_active_connection(
        self,
    ):
        session = self.select(CLOUD, allow=True)
        for choices in (
            [],
            [CLOUD, CLOUD],
            [CLOUD, LOCAL, CLOUD],
            [dict(CLOUD, key="bad key")],
            [dict(CLOUD, model="")],
            [dict(CLOUD, provider="absent")],
            [dict(CLOUD, base="https://other.example")],
            [dict(LOCAL, reuse=0)],
            [dict(CLOUD, reuse=0)],
        ):
            self.http(
                "/api/models",
                {
                    "action": "select",
                    "allowCloud": True,
                    "route": session["route"],
                    "choices": choices,
                },
                status=400,
            )
        replacement = self.select(
            {"provider": "openrouter", "model": "show/v2", "reuse": 0},
            route=session["route"],
            allow=True,
        )
        self.routed(session, status=400)
        self.routed(replacement)
        self.assertEqual(self.generate.call_args.args[3], KEY)
        self.generate.assert_called_once()

    def test_real_cue_validation_rejects_invented_cues_and_ignoring_explicit_values(
        self,
    ):
        for bad in (
            dict(ACCENT, c2=ACCENT["c1"]),
            dict(ACCENT, c1="12 85 72 glacier strike bass"),
        ):
            session = self.select(LOCAL, CLOUD, allow=True)
            self.generate.reset_mock()
            self.generate.side_effect = [bad, ACCENT]
            reply = self.routed(session, ARC)
            self.assertTrue(reply["fallback"])
            self.assertEqual(reply["used"], session["choices"][1])
            self.assertEqual([x["level"] for x in reply["result"]["looks"]], [96])
            self.assertEqual(
                [c.args[0] for c in self.generate.call_args_list],
                ["lmstudio", "openrouter"],
            )
        self.default.assert_not_called()

    def test_unavailable_model_switches_once_to_the_authorized_alternative(self):
        session = self.select(CLOUD, LOCAL, allow=True)
        self.generate.side_effect = [routes.api.ProviderError("Unavailable."), SCORE]
        reply = self.routed(session)
        self.assertTrue(reply["fallback"])
        self.assertEqual(reply["used"], session["choices"][1])
        self.assertEqual(reply["result"]["model"], LOCAL["model"])
        self.assertEqual([c.args[3] for c in self.generate.call_args_list], [KEY, ""])
        self.generate.reset_mock()
        self.generate.side_effect = routes.api.ProviderError("Offline.")
        rejected = self.routed(session, status=502)
        self.assertIn("fallback failed", rejected["error"])
        self.assertEqual(self.generate.call_count, 2)
        self.assertFalse(self.server.generating.locked())
        self.default.assert_not_called()

    def test_bad_project_or_route_never_retries_or_reverts_to_default(self):
        session = self.select(LOCAL, CLOUD, allow=True)
        for bad in (
            dict(REQUEST, roles=["invented"]),
            dict(ARC, targets=[9]),
            dict(ARC, cues=[dict(ARC["cues"][0], locked=True)]),
            {},
            [],
        ):
            self.routed(session, bad, status=400)
        self.routed({"route": "unknown"}, status=400)
        self.http(
            "/api/routed",
            {"route": session["route"], "input": REQUEST, "provider": "extra"},
            status=400,
        )
        self.generate.assert_not_called()
        self.default.assert_not_called()
        self.assertFalse(self.server.generating.locked())

    def test_revocation_while_primary_is_running_stops_cloud_fallback(self):
        session = self.select(LOCAL, CLOUD, allow=True)

        def unavailable(*args, **kwargs):
            self.book.configure({"action": "forget", "route": session["route"]})
            raise routes.api.ProviderError("Disconnected.")

        self.generate.side_effect = unavailable
        self.routed(session, status=400)
        self.generate.assert_called_once()
        self.assertEqual(self.generate.call_args.args[0], "lmstudio")
        self.assertEqual(self.book.sessions, {})

    def test_revoking_a_route_during_a_bad_score_prevents_its_revision_request(self):
        session = self.select(CLOUD, LOCAL, allow=True)

        def disconnect_during_completion(*args, **kwargs):
            self.book.configure({"action": "forget", "route": session["route"]})
            # The director normally retries a malformed eight-scene score.
            return dict(SCORE, drop="unknown movement")

        self.generate.side_effect = disconnect_during_completion
        self.routed(session, status=400)
        self.generate.assert_called_once()
        self.assertEqual(self.generate.call_args.args[0], "openrouter")

    def test_active_route_retries_score_validation_then_validates_fallback(self):
        session = self.select(CLOUD, LOCAL, allow=True)
        malformed = dict(SCORE, drop="unknown movement")
        self.generate.side_effect = [malformed, malformed, SCORE]
        reply = self.routed(session)
        self.assertEqual(
            [c.args[0] for c in self.generate.call_args_list],
            ["openrouter", "openrouter", "lmstudio"],
        )
        self.assertTrue(reply["fallback"])
        self.assertEqual(reply["result"]["model"], LOCAL["model"])
        self.assertEqual(reply["result"]["looks"][4]["name"], "Copper Sun")

    def test_a_changed_or_removed_endpoint_cannot_inherit_a_key_or_run_a_score(self):
        setting = "OPEN_AMBILIGHT_CUSTOM_BASE_URL"
        os.environ[setting] = "https://studio.example/v1"
        session = self.select(dict(CLOUD, provider="custom"), allow=True)
        for base in (
            "https://studio.example/other/v1",
            "https://other.example/v1",
            "http://127.0.0.1:9933/v1",
            "",
        ):
            os.environ[setting] = base
            self.routed(session, status=400)
            self.http(
                "/api/models",
                {
                    "action": "discover",
                    "allowCloud": True,
                    "route": session["route"],
                    "choices": [{"provider": "custom", "reuse": 0}],
                },
                status=400,
            )
        self.generate.assert_not_called()
        self.default.assert_not_called()

    def test_idle_expiry_manual_forget_and_clear_release_handles(self):
        with patch.object(routes, "time") as clock:
            clock.monotonic.return_value = 100
            a = self.select(LOCAL)
            b = self.select(CLOUD, allow=True)
            clock.monotonic.return_value = 100 + self.book.idle_limit - 1
            self.routed(a)
            clock.monotonic.return_value += 2
            self.routed(b, status=400)
            self.routed(a)
            self.assertEqual(
                self.http("/api/models", {"action": "forget", "route": a["route"]}),
                {"forgotten": True},
            )
            self.routed(a, status=400)
            c = self.select(LOCAL)
            self.book.clear()
            self.routed(c, status=400)
        self.assertEqual(self.generate.call_count, 2)
        self.assertTrue(
            all(c.args[0] == "lmstudio" for c in self.generate.call_args_list)
        )

    def test_only_exact_loopback_routes_accept_correctly_marked_requests(self):
        for path in ("/api/models", "/api/routed"):
            self.http(path, b"", method="OPTIONS", marker=None, status=204)
            for kwargs in (
                {"origin": "null"},
                {"origin": "https://example.invalid"},
                {"host": "localhost:5193"},
                {"marker": None},
                {"marker": "spotify"},
                {"extra": ("X-Studio-Input: director",)},
                {"extra": ("Origin: " + ai.ORIGIN,)},
                {"extra": ("Transfer-Encoding: chunked",)},
            ):
                self.http(path, {}, status=403, **kwargs)
            self.http(path + "?test", {}, status=403)
            self.http(path, b"{", status=400)
            self.http(path, b" " * (ai.MAX_BODY + 1), status=413)
            self.http(path, {}, extra=("Content-Length: 2",), status=413)
        self.generate.assert_not_called()

    def test_busy_generation_does_not_block_catalog_or_disconnect(self):
        selected = self.select(LOCAL)
        with self.server.generating:
            self.routed(selected, status=429)
            self.http("/api/models", {"action": "catalog"})
            self.http("/api/models", {"action": "forget", "route": selected["route"]})
        self.routed(selected, status=400)
        self.generate.assert_not_called()


if __name__ == "__main__":
    unittest.main()
