"""Constrained path directions for a single stage layer."""

import json
import unittest
from unittest.mock import patch

from scripts import ai_director as ai
from scripts.path_plan import PREFIX

SUMMARY = {
    "size": [20, 10, 10],
    "duration": 8,
    "bpm": 120,
    "count": 3,
    "selected": 2,
    "marks": [[1, 0, 3, 1.3, 4, "smooth"], [2, 4, 10, 1.3, 4, "smooth"], [3, 8, 17, 1.3, 4, "smooth"]],
}


def request(brief, **changes):
    return {"task": "plan", "brief": brief, "context": PREFIX + json.dumps({**SUMMARY, **changes})}


@patch.object(ai, "_complete")
class PathPlanTests(unittest.TestCase):
    def test_preserves_anchors_and_duration_and_adds_a_center_pause(self, complete):
        text = "Design an entrance from back left to front right with a pause in the middle over 8 beats"
        complete.return_value = {"command": "trace 15/85 32/68 50/50 68/32 85/15"}
        self.assertEqual(ai.direct(request(text)), {
            "commands": ["trace 15/85 32/68 50/50 50/50 68/32 85/15", "over 8 beats"]
        })
        schema = complete.call_args.args[0]["response_format"]["json_schema"]
        self.assertTrue(schema["strict"])
        self.assertEqual(schema["name"], "focus_path")
        for wrong in ("trace 85/15 32/68 50/50 68/32 15/85", "trace 15/85 90/80 50/50 68/32 85/15",
                      "key 2 raise 1 m", "trace 15/85 32/68 50/50 68/32 85/15\nmirror"):
            complete.return_value = {"command": wrong}
            with self.assertRaises(ai.ModelError):
                ai.direct(request(text))

    def test_limits_key_scope_and_preserves_known_measurements(self, complete):
        complete.return_value = {"command": "key 2 raise 0.25 m"}
        text = "Lift the selected mark just a little"
        self.assertEqual(ai.direct(request(text)), {"commands": ["key 2 raise 0.25 m"]})
        for invalid in ("key 3 raise 0.25 m", "key 2 right 0.25 m", "raise 0.25 m", "key 2 raise 2 m"):
            complete.return_value = {"command": invalid}
            with self.assertRaises(ai.ModelError):
                ai.direct(request(text))
        complete.return_value = {"command": "key 1 right 0.8 m"}
        explicit = "Move the first mark 0.8 metres to the right"
        self.assertEqual(ai.direct(request(explicit)), {"commands": ["key 1 right 0.8 m"]})
        complete.return_value = {"command": "key 1 right 0.9 m"}
        with self.assertRaises(ai.ModelError):
            ai.direct(request(explicit))

    def test_corrects_an_existing_path_without_replacing_it(self, complete):
        text = "Make it narrower, just a little"
        complete.return_value = {"command": "narrow 10%"}
        self.assertEqual(ai.direct(request(text)), {"commands": ["narrow 10%"]})
        for response in (None, [], {"command": 123}, {"command": "narrow 10%", "apply": True},
                         {"command": "narrow 10%\nleft 2 m"}, {"command": "trace 15/85 32/68 50/50 68/32 85/15"}):
            complete.return_value = response
            with self.assertRaises(ai.ModelError):
                ai.direct(request(text))

    def test_timing_refinements_keep_the_requested_direction(self, complete):
        for text, good, bad in (
            ("Make this walk slower", "over 9.6 s", "over 7.2 s"),
            ("Make the path faster", "over 7.2 s", "over 8.8 s"),
            ("Bring the selected mark earlier", "key 2 earlier 0.5 beats", "key 2 later 0.5 beats"),
            ("Move key 2 a full 2 beats later", "key 2 later 2 beats", "key 2 later 1 beats"),
        ):
            with self.subTest(text=text):
                complete.return_value = {"command": good}
                self.assertEqual(ai.direct(request(text)), {"commands": [good]})
                complete.return_value = {"command": bad}
                with self.assertRaises(ai.ModelError):
                    ai.direct(request(text))

    def test_rejects_bad_summaries_and_out_of_scope_requests_before_inference(self, complete):
        for changes in ({"size": [15, 20]}, {"count": 1}, {"tracks": []}, {"duration": float("inf")},
                        {"marks": [[1, 0, 1, 0, 2, "smooth"], [3, 2, 1, 0, 2, "smooth"]]},
                        {"bpm": True}, {"selected": 8}, {"marks": [None, None]},
                        {"size": [1, 1, 1]}):
            with self.assertRaises(ValueError):
                ai.direct(request("Design a new route", **changes))
        for text in ("activate fixtures", "make cue 2 wider", "change key 8", "enable output", "key 2 and key 3"):
            with self.assertRaises(ValueError):
                ai.direct(request(text))
        complete.assert_not_called()
