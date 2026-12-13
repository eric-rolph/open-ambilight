"""Exercise local choreography drafting using the same path as the model endpoint."""

import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from motion_plan import PREFIX, SHAPES

BASE = {"bpm": 128, "beats": 12, "scene": "build", "cueCount": 2, "layerCount": 4, "keys": 5, "loop": False}


def request(brief, **overrides):
    return {"task": "plan", "brief": brief, "context": PREFIX + json.dumps({**BASE, **overrides})}


@patch.object(ai, "_complete")
class MotionPlanTests(unittest.TestCase):
    def test_iris_and_diffusion_curves_keep_the_directed_endpoints(self, complete):
        brief = "Open the iris from 12% to 100% and reduce diffusion from 70% to 0%"
        complete.return_value = {"iris": "curve iris 12 16 28 57 100", "frost": "curve frost 70 50 25 5 0"}
        self.assertEqual(ai.direct(request(brief))["commands"], list(complete.return_value.values()))
        complete.return_value["iris"] = "curve iris 12 16 28 57 95"
        with self.assertRaises(ai.ModelError):
            ai.direct(request(brief))
        complete.reset_mock()
        for wrong in ("curve iris 0 105 50 75 0", "key 2 frost -1", "animate gobo iris"):
            with self.assertRaises(ValueError):
                ai.direct(request(wrong))
        complete.assert_not_called()

    def test_relative_edits_preserve_requested_scale_and_offset(self, complete):
        for brief, commands in [
            ("Reduce travel by 30 percent and increase intensity by 10 percent",
             ["scale travel 70", "scale level 110"]),
            ("Please dim by 20%", ["scale level 80"]),
            ("Make travel 25% smaller", ["scale travel 75"]),
            ("Raise zoom by 5 degrees and rotate hue by 20 degrees", ["offset zoom 5", "offset hue 20"]),
            ("Lower phase by 10 points, and reduce spread by 12 percentage points",
             ["offset phase -10", "offset spread -12"]),
            ("Make the beam width 12° narrower; rotate hue by -60°", ["offset zoom -12", "offset hue -60"]),
            ("Increase travel by 300%, dim by 100%", ["scale travel 400", "scale level 0"]),
            ("offset zoom -58\noffset hue 360\nscale phase 0\noffset spread -100\nscale travel 400\nscale level 100",
             ["offset zoom -58", "offset hue 360", "scale phase 0", "offset spread -100",
              "scale travel 400", "scale level 100"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {line.split()[1]: line for line in reversed(commands)}
                self.assertEqual(ai.direct(request(brief, loop=True))["commands"], commands)
        for line in ("scale level 20", "offset level -20", "scale travel 80", "curve level 5 10 50 10 5"):
            complete.return_value = {"level": line}
            with self.subTest(line=line), self.assertRaises(ai.ModelError):
                ai.direct(request("dim by 20%"))

    def test_qualitative_adjustments_bound_model_choice(self, complete):
        for value in (85, 90, 95):
            complete.return_value = {"level": f"scale level {value}"}
            self.assertEqual(ai.direct(request("Make it a little softer", loop=True)),
                             {"commands": [f"scale level {value}"]})
        for value in (0, 84, 96, 100, 110):
            complete.return_value = {"level": f"scale level {value}"}
            with self.subTest(value=value), self.assertRaises(ai.ModelError):
                ai.direct(request("Make it a little softer"))
        complete.return_value = {"zoom": "offset zoom -2", "level": "scale level 110"}
        self.assertEqual(ai.direct(request("Slightly lower zoom and gently increase brightness")),
                         {"commands": ["offset zoom -2", "scale level 110"]})

    def test_relative_edits_reject_ambiguous_mixed_and_unbounded_requests(self, complete):
        for brief in (
            "scale level -1", "scale hue 401", "offset travel -101", "offset zoom 59", "offset hue -361",
            "reduce travel by 101%", "increase brightness by 301%", "increase brightness by -10%",
            "increase spread by 14 degrees", "rotate hue by 10%", "raise zoom by 4 points",
            "reduce travel by 30", "reduce travel by 0.5%", "raise zoom by 2 degrees and lower zoom by 1 degree",
            "scale phase 90 and offset phase 10", "dim by 50% and make a new 8 beat loop",
            "shape breath 4 once 80, dim by 10%", "offset zoom 2 and curve spread 0 10 20 30 40",
            "key 2 intensity 30 and increase spread by 12%", "reduce intensity and travel by 15%",
            "increase zoom by 5 degrees including just the ending", "make it a little softer and faster",
        ):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()

    def test_shape_and_narrowing_zoom(self, complete):
        brief = "Build a rising 16 beat phrase and narrow the zoom toward the drop"
        complete.return_value = {"zoom": "curve zoom 40 30 20 10 4", "shape": "shape climb 16 once 90"}
        self.assertEqual(ai.direct(request(brief, loop=True)), {
            "commands": ["shape climb 16 once 90", "curve zoom 40 30 20 10 4"],
        })
        payload = complete.call_args.args[0]
        self.assertFalse(payload["stream"])
        self.assertNotIn("tools", payload)
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["required"], ["shape", "zoom"])
        self.assertFalse(schema["additionalProperties"])
        for key, value in complete.return_value.items():
            pattern = schema["properties"][key]["pattern"]
            self.assertTrue(re.fullmatch(pattern, value))
            self.assertFalse(re.fullmatch(pattern, "fixture 3 " + value))
        for incorrect in ("curve zoom 4 10 20 30 40", "curve zoom 40 30 20 10 61", "curve zoom 40 20 10 4"):
            complete.return_value["zoom"] = incorrect
            with self.subTest(wrong=incorrect), self.assertRaises(ai.ModelError):
                ai.direct(request(brief))

    def test_breath_seam_and_user_constraints(self, complete):
        brief = "Make an 8 beat loop that breathes, starting at 25 percent intensity"
        valid = {"shape": "shape breath 8 loop 75", "level": "curve level 25 62 90 60 25"}
        complete.return_value = valid
        self.assertEqual(ai.direct(request(brief)), {"commands": list(valid.values())})
        for wrong in ({"shape": "shape breath 8 once 75"}, {"shape": "shape hit 8 loop 75"},
                      {"shape": "shape breath 12 loop 75"}, {"level": "curve level 0 62 90 60 25"},
                      {"level": "curve level 25 62 90 60 35"}, {"level": "curve level 25 62 101 60 25"}):
            complete.return_value = {**valid, **wrong}
            with self.subTest(change=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request(brief))

    def test_edits_only_on_named_existing_keys(self, complete):
        for text, expected in [
            ("Set key 2 intensity to 65 percent", {"key2_level": "key 2 level 65"}),
            ("key 32 phase 100", {"key32_phase": "key 32 phase 100"}),
            ("Set hue to -180 degrees on key 5", {"key5_hue": "key 5 hue -180"}),
            ("keyframe 3 spread 20, key 3 travel 80 and key 4 zoom 2", {
                "key3_spread": "key 3 spread 20", "key3_travel": "key 3 travel 80", "key4_zoom": "key 4 zoom 2",
            }),
        ]:
            with self.subTest(text=text):
                complete.return_value = expected
                self.assertEqual(ai.direct(request(text, keys=32)), {"commands": list(expected.values())})
        for invalid in ("key 1 level 65", "key 2 phase 65", "key 2 level 64", "shape breath 4 loop 80"):
            complete.return_value = {"key2_level": invalid}
            with self.subTest(line=invalid), self.assertRaises(ai.ModelError):
                ai.direct(request("key 2 level 65"))

    def test_explicit_shapes_and_user_pinned_samples(self, complete):
        for name in SHAPES:
            for length in ("0.125", "3.514278", "1024"):
                phrase = f"shape {name} {length} once 100"
                complete.return_value = {"shape": phrase}
                self.assertEqual(ai.direct(request(phrase, keys=0)), {"commands": [phrase]})
        for expression, lines in [
            ("curve level 20 40 100 40 20", {"level": "curve level 20 40 100 40 20"}),
            ("A 2-bar tide with 80% depth", {"shape": "shape tide 8 once 80"}),
            ("Change the zoom from 35 to 5 degrees", {"zoom": "curve zoom 35 28 20 14 5"}),
            ("Make an 8 beat spectrum with hue starting at -90 and ending at 180", {
                "shape": "shape spectrum 8 once 95", "hue": "curve hue -90 -45 0 120 180"
            }),
            ("Design a 4 beat hit with travel and phase", {
                "shape": "shape hit 4 once 64", "phase": "curve phase 60 50 40 30 20",
                "travel": "curve travel 75 25 5 0 0",
            }),
        ]:
            with self.subTest(expression=expression):
                complete.return_value = lines
                self.assertCountEqual(ai.direct(request(expression))["commands"], lines.values())

    def test_creative_shape_choices_have_fixed_timing_and_bounded_depth(self, complete):
        for shape in SHAPES:
            line = f"shape {shape} 12 once 80"
            complete.return_value = {"shape": line}
            self.assertEqual(ai.direct(request("Design a cinematic entrance")), {"commands": [line]})
        for line in ("shape unknown 12 once 85", "shape climb 12 once 105", "shape tide 12.5 once 80",
                     "shape breath 12 once 0", "shape climb 12 once 1",
                     "shape release 12 loop 90", "shape hit 12 once 45\nkey 2 level 25"):
            complete.return_value = {"shape": line}
            with self.subTest(line=line), self.assertRaises(ai.ModelError):
                ai.direct(request("Design a cinematic entrance"))

    def test_human_duration_names_dynamics_and_generated_seams(self, complete):
        for brief, line in [
            ("Write a four beat hit", "shape hit 4 once 90"),
            ("Create a gentle 4-bar breath", "shape breath 16 once 37"),
            ("Make Gather 32 beats long", "shape climb 32 once 80"),
            ("Hold for one bar", "shape still 4 once 100"),
            ("Dim down over 4 beats", "shape fall 4 once 80"),
            ("Make a softer eight beat breath", "shape breath 8 once 80"),
            ("Create a dramatic quarter-beat impact", "shape hit 0.25 once 98"),
            ("Shape release 8 once 0", "shape release 8 once 0"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"shape": line}
                self.assertEqual(ai.direct(request(brief)), {"commands": [line]})
        complete.return_value = {"hue": "curve hue -80 0 60 120 170"}
        self.assertEqual(ai.direct(request("Set a smooth hue curve from -80 to 170 degrees", loop=True)),
                         {"commands": ["curve hue -80 0 60 120 170"]})
        complete.return_value = {"shape": "shape tide 8 loop 80", "spread": "curve spread 35 60 75 90 10"}
        self.assertEqual(ai.direct(request("Make an eight beat tidal loop with spread")),
                         {"commands": ["shape tide 8 loop 80", "curve spread 35 60 75 90 35"]})

    def test_invalid_context_never_reaches_model(self, complete):
        for k in BASE:
            summary = dict(BASE)
            del summary[k]
            with self.subTest(missing=k), self.assertRaises(ValueError):
                ai.direct({**request("Make a loop"), "context": PREFIX + json.dumps(summary)})
        for k, bad in [
            ("bpm", 39), ("bpm", 241), ("bpm", "128"), ("beats", 0.124), ("beats", 1024.01),
            ("beats", False), ("scene", "custom"), ("scene", []), ("keys", -1), ("keys", 33),
            ("keys", 1.5), ("keys", True), ("cueCount", 0), ("cueCount", 513),
            ("layerCount", 0), ("layerCount", 12289), ("loop", 1), ("loop", "false"),
            ("metadata", "private recording"),
        ]:
            with self.subTest(k=k, bad=bad), self.assertRaises(ValueError):
                ai.direct(request("Make a loop", **{k: bad}))
        for raw in ("bad", "[]", '{"keys":2,' + json.dumps(BASE)[1:]):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                ai.direct({**request("Make a loop"), "context": PREFIX + raw})
        complete.assert_not_called()

    def test_invalid_edits_never_reach_model(self, complete):
        for text in (
            "shape unknown 12 once 85", "shape release 4 loop 101", "shape breath 0.01 once 42",
            "shape fall 1200 once 40", "8 beats and 4 beats", "12 beats, depth -1", "8 beat loop once",
            "key 2 hue -181", "key 1 zoom 1", "key 2 spread 101", "key 3 level 0.5", "key 3 brightness -10",
            "key 0 level 40", "Set key 6 level to 70%", "key 2 zoom 20 and key 2 zoom 30", "key 2 focus 60",
            "curve level 25 50 25", "curve hue -180 -181 0 45 180", "curve zoom 2 4 8 12 72",
            "key 2 level 25 and shape release 4 loop 80", "loop for fixture 14", "loop for cue 6",
            "8 beats on the truss", "target layer 8", "loop all layers", "delete every keyframe",
            "enable output", "arm the rig", "8 beat strobe", "laser release", "repatch and breathe",
            "8 beats then send Art-Net", "activate hardware", "the weather today",
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                ai.direct(request(text))
        with self.assertRaises(ValueError):
            ai.direct(request("key 1 zoom 10", keys=0))
        many = ", ".join(f"key {i + 1} level 70" for i in range(32)) + ", key 1 zoom 20"
        with self.assertRaises(ValueError):
            ai.direct(request(many, keys=32))
        complete.assert_not_called()

    def test_missing_extra_and_out_of_scope_responses(self, complete):
        for response in (None, [], {}, {"shape": "shape tide 12 once 80"},
                         {"key2_level": "key 2 level 65", "zoom": "curve zoom 35 28 20 14 5"},
                         {"key2_level": 65}, {"key2_level": "key 2 level 65\nkey 2 hue 10"}):
            complete.return_value = response
            with self.subTest(response=response), self.assertRaises(ai.ModelError):
                ai.direct(request("Set key 2 intensity to 65 percent"))


if __name__ == "__main__":
    unittest.main()
