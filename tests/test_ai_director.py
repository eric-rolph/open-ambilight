"""No Spotify, LM Studio, credentials, live servers or attached lights needed."""
import io
import json
import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai

TRACK = "Harbor Lanterns - Violet Weather"
MOMENT = {
    "time": 17.642754, "scene": "groove", "energy": 0.52123, "bass": 0.7112, "brightness": 0.27,
    "confidence": 0.932, "motif": 9, "reason": "Returning synth",
}
REQUEST = {
    "track": TRACK, "brief": "Glass and embers", "style": "dream pop", "bpm": 109.35,
    "roles": ["wings", "center"], "live": False, "variation": 3, "moments": [MOMENT],
}


def sample_score():
    return {
        "title": "A quiet harbor",
        "story": "An amber spark returns as a bronze reflected sky.",
        **dict.fromkeys(ai.SCENES, "Quiet Resolve 0B1938 F2D499 93B882 mirror center 32 06"),
        "suspense": "Held Breath 005544 BBA901 FA8033 pixels wings 13 05",
        "breakdown": "Open Skies 14B8A3 3225AE FFCBBB wash center 25 08",
        "finale": "Radiant Sky A8FF4B 6C98F2 FA8033 vortex wings 93 25",
        "outro": "Last Echo 0011AB CC013A DFFFF0 wash center 30 05",
        "build": "Rapid Dawn 004A87 F672CA E57F42 fan center 74 12",
        "groove": "Orange Spark 04CABA 3A00E0 FA7E0C spark wings 55 13",
        "drop": "Fierce Tide CFA976 630056 FFACD7 impact wings 100 30",
    }


def completion(value):
    return json.dumps({"choices": [{"message": {"content": json.dumps(value)}}]}).encode()


class ScoreTests(unittest.TestCase):
    def test_revision_changes_the_handoff_without_inventing_unavailable_roles(self):
        import re
        draft = sample_score()
        draft["finale"] = "Radiant Sky A8FF4B 6C98F2 FA8033 fan wings 93 25"
        revised = dict(draft, finale=draft["finale"].replace("wings", "center"))
        replies = [draft, revised]

        def generate(payload):
            if len(replies) == 1:
                props = payload["response_format"]["json_schema"]["schema"]["properties"]
                self.assertIn("another group", json.loads(payload["messages"][1]["content"])["revision"])
                self.assertFalse(re.fullmatch(props["finale"]["pattern"], draft["finale"]))
                self.assertTrue(re.fullmatch(props["finale"]["pattern"], revised["finale"]))
                self.assertFalse(re.fullmatch(props["finale"]["pattern"], revised["finale"].replace("center","floor")))
            return replies.pop(0)

        score = ai.direct(dict(REQUEST, roles=["wings","center","truss"]), complete=generate)
        self.assertEqual(score["looks"][6]["lead"], "center")

    def test_tie_prefers_a_real_change_on_stage_over_unique_names(self):
        first = sample_score()
        second = dict(first, finale=first["finale"].replace("wings", "truss"))
        for scene in ("intro", "build", "outro"):
            words = second[scene].split()
            words[0:2] = ["Fierce", "Tide"] if scene != "outro" else ["Last", "Echo"]
            second[scene] = " ".join(words)
        roles = ["center", "wings", "truss"]
        self.assertEqual(ai._penalty(ai.parse_score(first, roles), "", roles),
                         ai._penalty(ai.parse_score(second, roles), "", roles))
        score = ai.direct(dict(REQUEST, roles=roles), complete=MagicMock(side_effect=[first, second]))
        self.assertEqual(score["looks"][6]["lead"], "truss")

    def test_retry_cannot_change_both_releases_to_the_same_new_effect(self):
        import re
        for roles in (["center"], ["wings", "center", "truss"]):
            first = {k: v.replace("wings", "center") for k, v in sample_score().items()}
            first["finale"] = first["finale"].replace("vortex", "fan")
            first["drop"] = first["drop"].replace("impact", "fan")
            replies = [first, dict(first, finale=first["finale"].replace("fan", "vortex"))]

            def answer(payload):
                if len(replies) == 1:
                    props = payload["response_format"]["json_schema"]["schema"]["properties"]
                    for effect in ai.EFFECTS:
                        drop = "Blazing Rain 004488 AA3344 556677 " + effect + " center 90 12"
                        finale = "Radiant Cloud 664488 AA3344 556677 " + effect + " " + roles[0] + " 90 12"
                        self.assertFalse(re.fullmatch(props["drop"]["pattern"], drop)
                                         and re.fullmatch(props["finale"]["pattern"], finale))
                return replies.pop(0)

            self.assertEqual(ai.direct(dict(REQUEST, roles=roles), complete=answer)["looks"][6]["effect"], "vortex")
            self.assertFalse(replies)

    def test_colorful_brief_revises_repeated_lead_hues_but_honors_neutrals(self):
        first = sample_score()
        for scene in ai.SCENES:
            parts = first[scene].split()
            parts[3] = "FF000A" if scene == "drop" else "FF0A00"
            first[scene] = " ".join(parts)
        looks = ai.parse_score(first, REQUEST["roles"])["looks"]
        self.assertTrue(ai._needs_hues(looks, "Vivid opening"))
        self.assertFalse(ai._needs_hues(looks, "Vivid monochrome"))
        self.assertFalse(ai._needs_hues(looks, "Quiet blue wash"))
        replies = [first, sample_score()]

        def answer(payload):
            if len(replies) == 1:
                import re
                prompt = json.loads(payload["messages"][1]["content"])
                self.assertIn("middle swatch", prompt["revision"])
                props = payload["response_format"]["json_schema"]["schema"]["properties"]
                options = prompt["middleSwatchOptions"]
                self.assertEqual(set(options), {"intro", "drop", "finale"})
                for scene, line in (("intro", "Quiet Dawn 123456 {} FEDCBA fan center 30 04"),
                                    ("drop", "Opening Sky 123456 {} FEDCBA impact wings 90 20"),
                                    ("finale", "Renewed Wave 123456 {} FEDCBA mirror center 85 22")):
                    self.assertFalse(re.fullmatch(props[scene]["pattern"], line.format("AAAAAA")))
                    for swatch in options[scene]:
                        self.assertTrue(re.fullmatch(props[scene]["pattern"], line.format(swatch)))
                    replies[0][scene] = line.format(options[scene][0])
            return replies.pop(0)

        chosen = ai.direct(dict(REQUEST, brief="Colourful finale"), complete=answer)
        self.assertFalse(ai._needs_hues(chosen["looks"], "spectrum"))
        self.assertFalse(replies)

    def test_scoring_uses_only_enabled_capability_counts(self):
        row = dict(units=4, color=3, pan=2, tilt=2, zoom=1, focus=0, iris=0,
                   frost=0, framing=0, pixels=0, name='private vendor tag')
        rows = [dict(row, role=group) for group in REQUEST['roles']]
        result = ai.evidence(dict(REQUEST, equipment=rows))
        self.assertEqual(result['equipment']['wings'], dict(units=4, color=3, pan=2, tilt=2, zoom=1))
        self.assertNotIn('private vendor tag', json.dumps(result))
        for invalid in (dict(color=5), dict(pan=-1), dict(zoom=True), dict(role='center'), dict(role='other')):
            with self.assertRaises(ValueError):
                ai.evidence(dict(REQUEST, equipment=[dict(rows[0], **invalid), rows[1]]))

    @patch.object(ai, "HTTPConnection")
    def test_joint_offline_score_can_finish_inside_the_director_review_window(self, connect):
        result = {"styles": ["chrome"], "wall": ["crown"]}
        conn = connect.return_value
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: completion(result))
        self.assertEqual(ai.direct({"task": "plan", "brief": "Chrome lighting, Crown wall",
                                    "context": "Production sections v2\nSections 1\n1 | drop | wall available"}), result)
        connect.assert_called_once_with("127.0.0.1", 1234, timeout=135)

    @patch.object(ai, "HTTPConnection")
    def test_local_structured_completion_and_exact_cue_order(self, connect):
        conn = connect.return_value
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: completion(sample_score()))
        result = ai.direct(dict(REQUEST, ignored="No pass-through"))
        connect.assert_called_once_with("127.0.0.1", 1234, timeout=60)
        method, path, raw, _ = conn.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        payload = json.loads(raw)
        self.assertEqual(payload["model"], ai.MODEL)
        self.assertEqual(payload["response_format"]["type"], "json_schema")
        self.assertIn("Create original looks", payload["messages"][0]["content"])
        self.assertIn("Create original looks", ai.DETAILED_PROMPT)
        prompt = json.loads(payload["messages"][1]["content"])
        self.assertEqual(prompt["track"], TRACK)
        self.assertNotIn("ignored", prompt)
        self.assertEqual(prompt["moments"], [[17.64, "groove", 52, 71, 27, 93, 9, "Returning synth"]])
        self.assertEqual([look["scene"] for look in result["looks"]], ai.SCENES)
        self.assertEqual(result["looks"][4], {
            "scene": "drop", "name": "Fierce Tide", "colors": ["#CFA976", "#630056", "#FFACD7"],
            "effect": "impact", "lead": "wings", "level": 1, "speed": 3,
        })
        self.assertEqual(result["looks"][0]["speed"], 0.6)
        conn.close.assert_called_once()

    @patch.object(ai, "HTTPConnection")
    def test_validation_precedes_inference(self, connect):
        self.assertEqual(len(ai.evidence(dict(REQUEST, moments=[MOMENT] * 90))["moments"]), 90)
        self.assertEqual(ai.evidence(dict(REQUEST, moments=[], live=True))["moments"], [])
        bad_requests = [
            dict(REQUEST, moments=[MOMENT] * 91), dict(REQUEST, roles=["elsewhere"]),
            dict(REQUEST, track=42), dict(REQUEST, bpm=float("nan")), dict(REQUEST, live=0),
        ]
        for k, v in [("scene", "solo"), ("motif", -1), ("time", False), ("confidence", 1.01), ("energy", "0.5")]:
            bad_requests.append(dict(REQUEST, moments=[dict(MOMENT, **{k: v})]))
        for data in bad_requests:
            with self.assertRaises(ValueError):
                ai.direct(data)
        connect.assert_not_called()

    @patch.object(ai, "HTTPConnection")
    def test_no_redirect_error_leak_or_invented_look(self, connect):
        conn = connect.return_value
        conn.getresponse.return_value = SimpleNamespace(status=302)
        with self.assertRaisesRegex(ai.ModelError, "302"):
            ai.direct(REQUEST)
        conn.request.assert_called_once()
        conn.getresponse.side_effect = TimeoutError
        with self.assertRaisesRegex(ai.ModelError, "timed out"):
            ai.direct(REQUEST)
        conn.getresponse.side_effect = OSError("internal details")
        with self.assertRaises(ai.ModelError) as failure:
            ai.direct(REQUEST)
        self.assertNotIn("internal details", str(failure.exception))

    @patch.object(ai, "HTTPConnection")
    def test_direct_route_rejects_ambiguous_fields_before_decoding_a_score(self, connect):
        content = json.dumps(sample_score())
        for text in ('{"drop":"hidden",' + content[1:], '{"extra":{"x":1,"x":2}}',
                     '{"extra":1e999}', '[]'):
            raw = json.dumps({"choices": [{"message": {"content": text}}]}).encode()
            response = io.BytesIO(raw)
            response.status = 200
            connect.return_value.getresponse.return_value = response
            with self.assertRaises(ai.ModelError):
                ai.direct(REQUEST)

    def test_sketch_changes_with_the_music_and_keeps_a_recurrent_hue(self):
        prompt = ai.evidence(REQUEST)
        sketch = ai._sketch(prompt)
        self.assertEqual(sketch, ai._sketch(prompt))
        self.assertEqual([row[0] for row in sketch], ai.SCENES)
        self.assertEqual(sketch[0][1], sketch[6][1])
        self.assertNotEqual(sketch[0][1], sketch[4][1])
        self.assertNotEqual(sketch, ai._sketch(dict(prompt, variation=5)))
        brighter = ai.evidence(dict(REQUEST, moments=[dict(MOMENT, brightness=.99)]))
        self.assertNotEqual(sketch, ai._sketch(brighter))

    def test_schema_is_checked_again_after_decoding(self):
        score = sample_score()
        score["outro"] = "Cold Dawn 000000 FFFFFF EEEEEE wash wings 0 02"
        dark = ai.parse_score(score, REQUEST["roles"])["looks"][-1]
        self.assertEqual(dark["colors"], ["#000000", "#FFFFFF", "#EEEEEE"])
        self.assertEqual((dark["level"], dark["speed"]), (0, 0.2))
        for key, value in (
            ("intro", score["intro"].replace("center", "floor")),
            ("groove", score["groove"].replace("spark", "lava")),
            ("finale", score["finale"].replace("93 25", "111 05")),
            ("outro", score["outro"].replace("0 02", "55 31")),
            ("drop", score["drop"].replace("CFA976", "CZZZ76")),
            ("title", "<unused26>"), ("story", "echo" * 20),
        ):
            with self.assertRaises(ai.ModelError):
                ai.parse_score(dict(score, **{key: value}), REQUEST["roles"])
        del score["finale"]
        with self.assertRaises(ai.ModelError):
            ai.parse_score(score, REQUEST["roles"])


    @patch.object(ai, "_complete")
    def test_model_selection_is_per_request(self, complete):
        complete.return_value = sample_score()
        for deep in (False, True, False):
            result = ai.direct(dict(REQUEST, deep=deep))
            expected = ai.DETAILED_MODEL if deep else ai.MODEL
            self.assertEqual(result["model"], expected)
            self.assertEqual(complete.call_args.args[0]["model"], expected)
            self.assertEqual(complete.call_args.args[0]["max_tokens"], 5100 if deep else 1800)
        with self.assertRaises(ValueError):
            ai.direct(dict(REQUEST, deep="true"))

    @patch.object(ai, "_complete")
    def test_repetitive_scan_revises_around_strongest_evidence_and_unique_moods(self, complete):
        import re
        rows = [dict(MOMENT, time=i, energy=i / 100) for i in range(90)]
        rows[8].update(scene="intro", confidence=1)
        rows[12].update(confidence=1)
        def generate(payload):
            source = json.loads(payload["messages"][1]["content"])
            if "revision" not in source:
                self.assertEqual(len(source["moments"]), 90)
                return {**sample_score(), **dict.fromkeys(ai.SCENES, "Glass City A41CB7 92BD04 AB81FF fan wings 55 07")}
            self.assertEqual([row[0] for row in source["moments"]], [8, 12])
            props = payload["response_format"]["json_schema"]["schema"]["properties"]
            self.assertTrue(re.fullmatch(props["intro"]["pattern"], "Quiet City A41CB7 92BD04 AB81FF fan wings 35 07"))
            self.assertFalse(re.fullmatch(props["intro"]["pattern"], "Still City A41CB7 92BD04 AB81FF fan wings 35 07"))
            first_words = [adjective for words in ai._MOODS.values() for adjective in words.split("|")]
            self.assertEqual(len(first_words), len(set(first_words)))
            return sample_score()
        complete.side_effect = generate
        result = ai.direct(dict(REQUEST, moments=rows))
        self.assertEqual(len({look["name"] for look in result["looks"]}), 8)
        self.assertEqual(complete.call_count, 2)

    @patch.object(ai, "_complete")
    def test_at_most_one_revision_and_keeps_best_valid_score(self, complete):
        flat = {**sample_score(), **dict.fromkeys(ai.SCENES, "Still Grey 444444 444444 444444 wash center 32 06")}
        complete.side_effect = [flat, sample_score()]
        self.assertEqual(ai.direct(REQUEST)["looks"][4]["name"], "Fierce Tide")
        self.assertEqual(complete.call_count, 2)
        complete.side_effect = [flat, {"title": "Partial"}]
        self.assertEqual(ai.direct(REQUEST)["looks"][4]["name"], "Still Grey")
        self.assertEqual(complete.call_count, 4)
        complete.side_effect = [{}, {}]
        with self.assertRaises(ai.ModelError):
            ai.direct(REQUEST)
        self.assertEqual(complete.call_count, 6)


class InputTests(unittest.TestCase):
    def test_spotify_reader_shared_and_stops_when_idle(self):
        clock = [0]
        stop = threading.Event()

        def packets():
            yield json.dumps({"track": TRACK, "position": 4.2, "duration": 110, "timeline": True, "playing": True})
            stop.wait(4)

        proc = MagicMock()
        proc.stdout.__enter__.return_value = packets()
        proc.poll.return_value = None
        proc.terminate.side_effect = stop.set
        start = MagicMock(return_value=proc)
        feed = ai.SpotifyTimeline(start, lambda: clock[0])
        try:
            self.assertEqual(feed.read()["track"], TRACK)
            clock[0] = 1.5
            self.assertAlmostEqual(feed.read()["position"], 5.7)
            start.assert_called_once()
            clock[0] = 3
            self.assertEqual(feed.read(), {"track": "", "timeline": False})
            clock[0] = 14
            feed.reap()
            proc.terminate.assert_called_once()
        finally:
            feed.reap(True)
            stop.set()

    def test_unsupported_platform_does_not_fabricate_track(self):
        self.assertEqual(ai.SpotifyTimeline(MagicMock(side_effect=OSError)).read(), {"track": "", "timeline": False})

    def setUp(self):
        self.server = SimpleNamespace(spotify=MagicMock(), generating=threading.Lock(), detail_gate=threading.Lock())
        self.server.spotify.read.return_value = {"track": TRACK, "timeline": False}

    def request(self, method="POST", path="/api/track", origin=ai.ORIGIN, marker="director", body=b"{}", host=None):
        # Exercise the actual HTTP parser and response headers without binding a port.
        headers = [
            f"{method} {path} HTTP/1.1", f"Host: {host or '127.0.0.1:5193'}", f"Origin: {origin}",
            f"Content-Length: {len(body)}", "Content-Type: application/json",
        ]
        if marker:
            headers.append(f"X-Studio-Input: {marker}")
        request = MagicMock()
        request.makefile.return_value = io.BytesIO(("\r\n".join(headers) + "\r\n\r\n").encode() + body)
        ai.DirectorHandler(request, ("127.0.0.1", 1), self.server)
        response = b"".join(call.args[0] for call in request.sendall.call_args_list)
        head, content = response.split(b"\r\n\r\n", 1)
        return int(head.split()[1]), head, json.loads(content) if content else None

    def test_origin_marker_host_body_and_route(self):
        status, headers, _ = self.request("OPTIONS", marker=None, body=b"")
        self.assertEqual(status, 204)
        self.assertIn(b"Access-Control-Allow-Origin: http://127.0.0.1:5191", headers)
        self.assertIn(b"Content-Type, X-Studio-Input", headers)
        for params in ({"origin": "null"}, {"host": "localhost:5193"}, {"marker": None},
                       {"marker": "spotify"}, {"path": "/api/other"}, {"path": "/api/track?q=1"}):
            self.assertEqual(self.request(**params)[0], 403)
        self.assertEqual(self.request(body=b"{")[0], 400)
        self.assertEqual(self.request(body=b"[]")[0], 400)
        self.assertEqual(self.request(body=b" " * 65537)[0], 413)
        self.server.spotify.read.assert_not_called()
        status, headers, data = self.request()
        self.assertEqual(status, 200)
        self.assertIn(b"Cache-Control: no-store", headers)
        self.assertEqual(data["track"], TRACK)

    @patch.object(ai, "direct", return_value={"model": "quick"})
    def test_quick_does_not_wait_for_a_discarded_detailed_request(self, direct):
        with self.server.detail_gate:
            self.assertEqual(self.request(path="/api/direct", body=b'{"deep":true}')[0], 429)
            self.assertEqual(self.request(path="/api/direct", body=b'{"deep":false}')[0], 200)
        self.assertEqual(direct.call_count, 1)

    @patch.object(ai, "direct")
    def test_director_releases_capacity_on_model_failure(self, direct):
        with self.server.generating:
            self.assertEqual(self.request(path="/api/direct")[0], 429)
            self.assertEqual(self.request(path="/api/track")[0], 200)
        direct.side_effect = ai.ModelError("No inference available")
        status, _, result = self.request(path="/api/direct")
        self.assertEqual(status, 502)
        self.assertEqual(result, {"error": "No inference available"})
        self.assertFalse(self.server.generating.locked())


if __name__ == "__main__":
    unittest.main()
