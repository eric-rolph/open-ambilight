"""Offline tests for the private Classic cue route and the Studio score parser."""

import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
import cue_worker as worker
import model_providers as api
from model_routes import RouteBook


CHOICE = {"provider": worker.ID, "model": worker.DEFAULT_MODEL}
LOCAL = {"provider": "lmstudio", "model": "local-fallback"}
BASE = "https://private.example/hidden-prefix"
INPUT = {
    "track": "Unpublished title",
    "brief": "Amber opening. Section peaks 0-9 (drums, bass, voice, other). Hidden digest.",
    "style": "Prism",
    "variation": 1,
    "bpm": 122,
    "live": False,
    "roles": ["truss", "floor", "rim"],
    "moments": [
        dict(
            time=5,
            scene="intro",
            motif=10,
            energy=0.3,
            bass=0.4,
            brightness=0.5,
            confidence=0.9,
            reason="Private note",
        ),
    ],
}


class Reply(io.BytesIO):
    def __init__(self, data, status=200):
        raw = json.dumps(data).encode()
        super().__init__(raw)
        self.length = len(raw)
        self.status = status


def sheet():
    return {
        "cached": True,
        "model": worker.DEFAULT_MODEL,
        "cueSheet": {
            "customPalette": ["#FF2400", "#ff9500", "#fff5d6"],
            "storyArc": "Untrusted story",
            "cues": [
                {"section": "breakdown", "groups": ["not-a-role"]},
                {"section": "verse", "groups": ["floor"], "phaser": "daft_matrix"},
                {"section": "build", "phaser": "squeeze_fanout"},
                {"section": "drop", "groups": ["rim"], "contrast": 0.8, "speed": 2},
                {
                    "section": "drop",
                    "groups": ["rim"],
                    "customPalette": ["#112233"] * 3,
                },
            ],
        },
    }


class CueTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {worker.ENV: BASE}, clear=True))
        self.local = self.enterContext(patch.object(api, "HTTPConnection"))
        self.secure = self.enterContext(patch.object(api, "HTTPSConnection"))
        self.book = RouteBook()

    def choose(self, *choices, allow=True, action="select"):
        return self.book.configure(
            dict(action=action, choices=list(choices), allowCloud=allow)
        )

    def send(self, session, data=INPUT):
        return self.book.request(
            {"route": session["route"], "input": data}, ai.direct, ai.ModelError
        )

    def test_private_opt_in_only_and_no_session_keys(self):
        rows = self.book.configure({"action": "catalog"})["providers"]
        item = next(r for r in rows if r["id"] == worker.ID)
        self.assertFalse(item["local"])
        self.assertTrue(item["configured"])
        self.assertNotIn("private.example", json.dumps(rows))
        self.assertNotIn("hidden-prefix", json.dumps(rows))
        for action in ("select", "discover"):
            with self.assertRaises(ValueError):
                self.choose(CHOICE, allow=False, action=action)
            with self.assertRaises(ValueError):
                self.choose(dict(CHOICE, key="do-not-send"), action=action)
        with self.assertRaises(ValueError):
            self.choose(LOCAL, CHOICE, allow=False)
        with self.assertRaises(api.ProviderError):
            api.models(worker.ID, "do-not-send")
        session = self.choose(CHOICE)
        os.environ[worker.ENV] = "https://changed.example"
        with self.assertRaisesRegex(ValueError, "changed"):
            self.send(session)
        os.environ["OPEN_AMBILIGHT_PROVIDERS_JSON"] = json.dumps(
            [
                {"id": worker.ID, "base": BASE, "name": "Override"},
            ]
        )
        os.environ["VITE_DEFAULT_CLOUDFLARE_URL"] = BASE
        for url in (
            "",
            "http://worker.example",
            "http://127.0.0.1",
            BASE + "?secret=1",
        ):
            os.environ[worker.ENV] = url
            self.assertNotIn(worker.ID, {r["id"] for r in api.providers()})
        self.secure.assert_not_called()
        self.local.assert_not_called()

    def test_discovery_and_scoring_minimize_information(self):
        connection = self.secure.return_value
        connection.getresponse.side_effect = [Reply({"ok": True}), Reply(sheet())]
        self.assertEqual(
            self.choose(CHOICE, action="discover")["models"], [worker.DEFAULT_MODEL]
        )
        session = self.choose(CHOICE)
        reply = self.send(session)
        self.assertFalse(reply["fallback"])
        self.assertNotIn("Untrusted", json.dumps(reply))
        health, cue = connection.request.call_args_list
        self.assertEqual(health.args[:3], ("GET", "/hidden-prefix/health", None))
        self.assertEqual(cue.args[:2], ("POST", "/hidden-prefix/api/cue"))
        for call in (health, cue):
            self.assertNotIn("Authorization", call.args[3])
        body = json.loads(cue.args[2])
        self.assertEqual(body["directive"], "Amber opening.")
        self.assertEqual(body["mood"], "Prism · 122 BPM")
        self.assertRegex(body["track"], "^Studio sketch [a-f0-9]{16}$")
        self.assertEqual(
            body, worker.request(CHOICE["model"], dict(INPUT, track="different"))
        )
        self.assertNotEqual(
            body["track"],
            worker.request(CHOICE["model"], dict(INPUT, variation=2))["track"],
        )
        for value in (
            "Unpublished",
            "Hidden",
            "truss",
            "Private",
            "equipment",
            "reason",
            "moments",
        ):
            self.assertNotIn(value, json.dumps(body))
        score = reply["result"]
        looks = score["looks"]
        self.assertIn("Cached worker", score["story"])
        self.assertIn("3 inferred", score["story"])
        self.assertEqual([look["scene"] for look in looks], ai.SCENES)
        self.assertEqual(len({tuple(look["colors"]) for look in looks}), 8)
        self.assertTrue(all(len(set(look["colors"])) == 3 for look in looks))
        self.assertTrue(all(look["lead"] in INPUT["roles"] for look in looks))
        self.assertEqual(looks[1]["lead"], "floor")
        self.assertNotEqual(looks[4]["lead"], looks[6]["lead"])
        self.assertLess(looks[3]["level"], looks[4]["level"] - 0.45)
        self.assertEqual(ai._penalty(score, INPUT["brief"]), 0)

    def test_studio_schema_numeric_bounds_and_hardware_aware_fit(self):
        data = dict(
            INPUT,
            equipment=[
                dict(
                    role=r,
                    units=2,
                    color=2,
                    pixels=0,
                    pan=0,
                    tilt=0,
                    zoom=0,
                    focus=0,
                    iris=0,
                    frost=0,
                    framing=0,
                )
                for r in INPUT["roles"]
            ],
        )
        prompt = ai.evidence(data)
        for color in ["#000000", "#ffffff", "#666666", "#ffeedd"]:
            response = sheet()["cueSheet"]
            response["customPalette"] = [color] * 3
            result = worker.score(worker.DEFAULT_MODEL, prompt, response)
            schema = ai.score_schema(prompt["roles"])["properties"]
            for scene in ai.SCENES:
                self.assertRegex(result[scene], schema[scene]["pattern"])
            self.assertNotIn("pixels", result["groove"])
            self.assertNotIn("fan", result["build"])
            looks = ai.parse_score(result, prompt["roles"])["looks"]
            self.assertEqual(len({tuple(look["colors"]) for look in looks}), 8)
            self.assertTrue(all(len(set(look["colors"])) == 3 for look in looks))

    def test_rejected_sheet_falls_back_once_without_echoing_the_body(self):
        response = sheet()
        response["cueSheet"]["cues"][2]["speed"] = float("nan")
        self.secure.return_value.getresponse.return_value = Reply(response)
        fallback = worker.score(worker.DEFAULT_MODEL, INPUT, sheet())
        self.local.return_value.getresponse.return_value = Reply(
            {
                "choices": [{"message": {"content": json.dumps(fallback)}}],
            }
        )
        result = self.send(self.choose(CHOICE, LOCAL))
        self.assertTrue(result["fallback"])
        self.assertEqual(result["used"]["provider"], LOCAL["provider"])
        self.secure.return_value.request.assert_called_once()
        self.local.return_value.request.assert_called_once()

    def test_health_errors_bad_or_redirected_sheets_and_changed_model_are_rejected(
        self,
    ):
        self.secure.return_value.getresponse.side_effect = [
            Reply({"ok": 1}),
            Reply({}, 302),
            Reply(dict(sheet(), model="different")),
            Reply({"cues": []}),
            Reply({"cues": [{"section": "verse", "customPalette": ["bad"]}]}),
        ]
        with self.assertRaises(api.ProviderError):
            self.choose(CHOICE, action="discover")
        for _ in range(4):
            with self.assertRaises(ai.ModelError):
                self.send(self.choose(CHOICE))
        self.assertEqual(self.secure.return_value.request.call_count, 5)
        self.local.assert_not_called()

    def test_unsupported_task_goes_directly_to_consenting_fallback(self):
        arc = dict(
            task="arc",
            style="festival",
            bpm=128,
            duration=4,
            brief="Cue 1 glacier strike level 96 motion 85 width 72.",
            targets=[1],
            cues=[
                dict(
                    n=1,
                    start=0,
                    end=4,
                    section="drop",
                    locked=False,
                    energy=90,
                    bass=98,
                    air=30,
                    attacks=48,
                    tone=40,
                    rise=7,
                    level=60,
                    motion=56,
                    width=70,
                    palette="moon",
                    shape="steady",
                )
            ],
        )
        with self.assertRaisesRegex(ai.ModelError, "sections only"):
            self.send(self.choose(CHOICE), arc)
        answer = dict(
            c1="96 85 72 glacier strike bass",
            title="Cyan Burst",
            story="A cold wash breaks into blue.",
        )
        self.local.return_value.getresponse.return_value = Reply(
            {
                "choices": [{"message": {"content": json.dumps(answer)}}],
            }
        )
        result = self.send(self.choose(CHOICE, LOCAL), arc)
        self.assertTrue(result["fallback"])
        self.assertEqual(result["result"]["looks"][0]["level"], 96)
        self.secure.assert_not_called()
        self.local.return_value.request.assert_called_once()

    def test_scoped_model_ids_also_work_on_chat_endpoints(self):
        for value in (
            "@other/x/y",
            "@cf/../model",
            "@cf/a/",
            "@cf/x/model?str",
            "@cf/y/m" + "a" * 255,
        ):
            with self.assertRaises(ValueError):
                self.choose(dict(CHOICE, model=value))
        self.local.return_value.getresponse.side_effect = [
            Reply({"data": [{"id": worker.DEFAULT_MODEL}]}),
            Reply({"choices": [{"message": {"content": '{"test":1}'}}]}),
        ]
        self.assertEqual(api.models("lmstudio"), [worker.DEFAULT_MODEL])
        self.choose(dict(LOCAL, model=worker.DEFAULT_MODEL))
        self.assertEqual(
            api.complete("lmstudio", worker.DEFAULT_MODEL, {}), {"test": 1}
        )
        self.secure.assert_not_called()
