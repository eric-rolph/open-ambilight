"""Exercise timing prompts through the AI Director without opening a model server."""

import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from timing_plan import GROUPS, LANES, ORDERS, PREFIX, PRESETS

BASE = {"bpm": 128, "count": 4, "scene": "build", "fade": 1.25, "order": "left", "stagger": 25}


def request(brief, **values):
    return {"task": "plan", "brief": brief, "context": PREFIX + json.dumps({**BASE, **values})}


def answer(*lines):
    def key(line):
        fields = line.split()
        return "_".join(fields[:2]) if fields[0] in ("lane", "group") else fields[0]
    return {key(line): line for line in reversed(lines)}


@patch.object(ai, "_complete")
class TestTimingPlan(unittest.TestCase):
    def test_fixture_endpoints_scope_and_model_choices(self, complete):
        for phrase, line in [
            ("On fixtures 1-4, pan from 0 to 50%", "fixture 1-4 pan 0 50 out"),
            ("Snap iris on fixture 1 at 70%", "fixture 1 iris 70 70 hold"),
            ("On fixtures 1-3, 8, tilt from 0.2 seconds to 1.5 seconds linear", "fixture 1-3,8 tilt 0.2s 1.5s linear"),
            ("On selected fixtures, set framing from 0 to 2 beats", "fixture 4,6-8 framing 0b 2b smooth"),
            ("Delay color on fixture 4 until 25%", "fixture 4 color 25 100 smooth"),
            ("Clear gobo timing on fixtures 1-3", "fixture 1-3 gobo clear"),
            ("Fixture 3 all clear", "fixture 3 all clear"),
            ("Fixture 4 iris 10 50 smooth", "fixture 4 iris 10 50 smooth"),
            ("Fan pan left to right across selected fixtures by 45%", "fixture 4,6-8 pan fan left 45"),
            ("On fixtures 1-6, fan color center out by 20 percent, smooth", "fixture 1-6 color fan center 20 smooth"),
            ("fixture 1-6 pan fan left 45", "fixture 1-6 pan fan left 45"),
            ("Score iris on selected fixtures", "fixture 4,6-8 iris score"),
            ("fixture 1-6 pan score", "fixture 1-6 pan score"),
        ]:
            with self.subTest(phrase=phrase):
                complete.return_value = {"fixture_1": line}
                self.assertEqual(ai.direct(request(phrase, fixtures=8, selection="4,6-8")), {"commands": [line]})
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
                self.assertTrue(re.fullmatch(schema["properties"]["fixture_1"]["pattern"], line))
        for line in ("fixture 1,2 pan 0 50 smooth", "fixture 1-4 iris 0 50 smooth", "fixture 1-4 pan 0s 50s smooth",
                     "fixture 1-4 pan 0 50 hold", "lane position 0 50 smooth"):
            complete.return_value = {"fixture_1": line}
            with self.subTest(line=line), self.assertRaises(ai.ModelError):
                ai.direct(request("On fixtures 1-4, pan from 0 to 50%", fixtures=8))

    def test_bad_fixture_requests_never_reach_model(self, complete):
        for phrase in ("Snap iris on selected fixtures at 30%", "On fixture 1, truss from 30 to 60%",
                       "On fixtures 1-3, set tilt from 10% to 2s", "On fixtures 3, snap iris at 110%",
                       "Clear iris timing on fixture 0", "fixture 1-8 pan 0 100 out",
                       "fixture 1-3 iris 0 30 out\nfixture 3 iris clear",
                       "fixture 1 all clear\nfixture 1 pan 0 40 in",
                       "fixture 1 pan fan left 10", "fixture 1-4 tilt fan left 101"):
            with self.subTest(phrase=phrase), self.assertRaises(ValueError):
                ai.direct(request(phrase, fixtures=5))
        for bad in ({"fixtures": True}, {"fixtures": 2, "selection": "1-3"}, {"fixtures": 2, "selection": "1\nfade"},
                    {"fixtures": 2, "selection": None}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(request("preset drift", **bad))
        complete.assert_not_called()

    def test_spoken_timing_requests_and_schema(self, complete):
        for brief, lines in [
            ("Use a four beat fade, sweep from left to right with 40 percent stagger",
             ["fade 4 beats", "wave left 40"]),
            ("Move first, then bring up intensity over two seconds",
             ["fade 2 seconds", "lane position 0 50 smooth", "lane up 50 100 in"]),
            ("Delay color until 60 percent, snap the beam at 75 percent",
             ["lane color 60 100 linear", "lane beam 75 75 hold"]),
            ("Bring side towers in over the last half", ["group wings 50 100"]),
            ("Set position from 20 to 80 percent, smooth", ["lane position 20 80 smooth"]),
            ("Sweep from right to left with 19.25% stagger", ["wave right 19.25"]),
            ("Bring floor in over the first quarter", ["group floor 0 25"]),
            ("Set pan and tilt from .5% to 99.9999%, out", ["lane position 0.5 99.9999 out"]),
            ("Stagger by 18.75 percent", ["wave left 18.75"]),
            ("Finish intensity down by 35%, in", ["lane down 0 35 in"]),
            ("Set fade to 0 seconds", ["fade 0 seconds"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = answer(*lines)
                self.assertEqual(ai.direct(request(brief)), {"commands": lines})
                body = complete.call_args.args[0]
                self.assertNotIn("tools", body)
                self.assertFalse(body["stream"])
                schema = body["response_format"]["json_schema"]["schema"]
                self.assertFalse(schema["additionalProperties"])
                self.assertEqual(set(schema["required"]), set(complete.return_value))
                for key, line in complete.return_value.items():
                    pattern = schema["properties"][key]["pattern"]
                    self.assertTrue(re.fullmatch(pattern, line))
                    self.assertFalse(re.fullmatch(pattern, line + "\nfade 1 seconds"))

    def test_creative_choices_respect_timing_and_avoid_unrequested_replacement(self, complete):
        brief = "Design a gentle 8 beat transition for the breakdown"
        for name in ("drift", "bloom", "settle"):
            lines = ["preset " + name, "fade 8 beats"]
            complete.return_value = answer(*lines)
            self.assertEqual(ai.direct(request(brief)), {"commands": lines})
        for lines in (["preset chase", "fade 8 beats"], ["preset drift", "fade 8 seconds"],
                      ["preset drift", "fade 4 beats"], ["preset drift"], ["fade 8 beats"]):
            complete.return_value = answer(*lines)
            with self.subTest(lines=lines), self.assertRaises(ai.ModelError):
                ai.direct(request(brief))
        complete.return_value = answer("preset drift", "fade 8 beats")
        with self.assertRaises(ai.ModelError):
            ai.direct(request("Use an 8 beat fade"))

    def test_all_literal_commands_and_musical_duration_limits(self, complete):
        for name in PRESETS:
            lines = ["preset " + name, "fade 120 seconds"]
            complete.return_value = answer(*lines)
            self.assertEqual(ai.direct(request("fade 120 seconds\npreset " + name))["commands"], lines)
        for direction in ORDERS:
            line = "wave " + direction + " 90"
            complete.return_value = answer(line)
            self.assertEqual(ai.direct(request(line))["commands"], [line])
        lines = [f"group {k} 12.9876 99.9999" for k in GROUPS]
        lines += [f"lane {k} 40 40 hold" for k in LANES]
        complete.return_value = answer(*lines)
        self.assertEqual(ai.direct(request("; ".join(lines)))["commands"], lines)
        for bpm in (40, 128.125, 240):
            line = f"fade {bpm * 2} beats"
            complete.return_value = answer(line)
            self.assertEqual(ai.direct(request(line, bpm=bpm))["commands"], [line])
            with self.assertRaises(ValueError):
                ai.direct(request(f"fade {bpm * 2 + 0.0001} beats", bpm=bpm))

    def test_rejects_malformed_unscoped_and_duplicate_edits(self, complete):
        for brief in (
            "arm output", "enable DMX", "bring in haze", "blackout", "delete cue 2", "go to cue 3",
            "change all cues", "start playback", "set fixture 4 from 0 to 100", "preset strobe",
            "snap beam at 101%", "delay color until -0.1%", "set position from 80 to 20", "wave forward 91",
            "lane color 0 100 jump", "group left 50 100", "group floor 40 80 in", "wave unsupported 30",
            "fade -1 seconds", "fade 120.1 seconds", "fade 1.12345 beats", "fade 4 seconds and fade 3 beats",
            "preset bloom; preset score", "wave forward 80; wave reverse 90", "group wings 0 90, group wings 20 80",
            "set position from 0 to 50 and snap position at 60%", "fade 3 seconds then target cue 9",
            "snap the beam at 60 percent, replace the rig", "set the weather", "use a four beat fade and strobe",
        ):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()

    def test_bad_context_is_rejected_before_generation(self, complete):
        for k in BASE:
            context = {key: v for key, v in BASE.items() if key != k}
            with self.subTest(missing=k), self.assertRaises(ValueError):
                ai.direct({**request("preset score"), "context": PREFIX + json.dumps(context)})
        for k, value in [
            ("bpm", 39), ("bpm", 241), ("bpm", False), ("count", 0), ("count", 513),
            ("count", 1.5), ("count", True), ("scene", "sing"), ("scene", []), ("fade", -1),
            ("fade", 121), ("fade", True), ("stagger", 91), ("stagger", float("nan")),
            ("order", "outside"), ("title", "song.wav"),
        ]:
            with self.subTest(field=k), self.assertRaises(ValueError):
                ai.direct(request("preset score", **{k: value}))
        for raw in ("bad", "[]", '{"fade":1,' + json.dumps(BASE)[1:]):
            with self.assertRaises(ValueError):
                ai.direct({**request("preset score"), "context": PREFIX + raw})
        complete.assert_not_called()

    def test_model_cannot_change_targets_values_or_easing(self, complete):
        for bad in (None, [], {}, {"fade": "fade 1 seconds"}, {"lane_position": 1},
                    answer("lane position 20 80 smooth", "wave left 50"),
                    {"lane_position": "lane up 20 80 smooth"}, answer("lane position 20 80 hold"),
                    answer("lane position 25 80 smooth"), {"lane_position": "lane position 20 80 smooth\nplay"}):
            complete.return_value = bad
            with self.subTest(response=bad), self.assertRaises(ai.ModelError):
                ai.direct(request("Set position from 20 to 80 percent, smooth"))


if __name__ == "__main__":
    unittest.main()
