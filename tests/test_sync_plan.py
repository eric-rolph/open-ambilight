"""Constrained timecode drafts through the Director entry point, without a model server."""

import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from sync_plan import PREFIX

BASE = {
    "bpm": 128, "duration": 120, "rate": "30", "origin": 108000,
    "ripple": False, "linkFx": True, "linkTake": False, "roles": "igbdrbf", "selected": [3, 4],
}


def request(brief, **values):
    return {"task": "plan", "brief": brief, "context": PREFIX + json.dumps({**BASE, **values})}


@patch.object(ai, "_complete")
class TestSyncPlan(unittest.TestCase):
    def test_explicit_edits_pin_targets_directions_and_units(self, complete):
        for brief, line in [
            ("Move the drop two frames earlier", "shift drop -2 frames"),
            ("Delay the builds by half a beat", "shift build 0.5 beats"),
            ("Shift cues 4 to 6 later by 120 ms", "shift 4-6 120 ms"),
            ("Snap the drops to beats", "snap drop beat"),
            ("Align peaks to the nearest attacks", "snap peaks attack"),
            ("Snap builds to transients", "snap build attack"),
            ("Snap the selected cues to markers", "snap selected marker"),
            ("Move cue 3 to 01:00:07:12", "move 3 01:00:07:12"),
            ("Align selected cues to the nearest frame", "snap selected frame"),
            ("Advance the climaxes by 1.25 seconds", "shift finale -1.25 seconds"),
            ("Move the peaks one frame earlier", "shift peaks -1 frames"),
            ("Delay cue 2 by a quarter beat", "shift 2 0.25 beats"),
            ("shift selected -0.125 seconds", "shift selected -0.125 seconds"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"edit1": line}
                self.assertEqual(ai.direct(request(brief)), {"commands": [line]})
                body = complete.call_args.args[0]
                self.assertNotIn("tools", body)
                schema = body["response_format"]["json_schema"]["schema"]
                self.assertFalse(schema["additionalProperties"])
                self.assertEqual(schema["required"], ["edit1"])
                pattern = schema["properties"]["edit1"]["pattern"]
                self.assertTrue(re.fullmatch(pattern, line))
                self.assertFalse(re.fullmatch(pattern, line + "\nshift all 1 ms"))

    def test_multiple_scopes_are_disjoint_and_returned_in_request_order(self, complete):
        complete.return_value = {"edit2": "snap peaks beat", "edit1": "shift build 2 frames"}
        self.assertEqual(ai.direct(request("Delay builds by two frames, snap peaks to beats")),
                         {"commands": ["shift build 2 frames", "snap peaks beat"]})
        for brief in ("snap peaks beat, shift drop 3 ms", "snap selected beat and delay builds by 2 frames",
                      "snap 2-4 beat\nsnap 4-6 frame", "shift all -2 frames\nsnap selected beat"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        self.assertEqual(complete.call_count, 1)

    def test_small_nudge_limits_model_choice_to_the_requested_direction(self, complete):
        req = request("Nudge the selected cues slightly earlier")
        for value in (1, 2, 3):
            line = f"shift selected -{value} frames"
            complete.return_value = {"edit1": line}
            self.assertEqual(ai.direct(req), {"commands": [line]})
        for wrong in ("shift selected -4 frames", "shift selected 1 frames", "shift selected -2 seconds",
                      "shift drop -1 frames", "shift all -2 frames"):
            complete.return_value = {"edit1": wrong}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(req)

    def test_timecode_checks_rollover_and_drop_frame(self, complete):
        for rate, origin, code in [("29.97df", 1650, "00:01:00;02"), ("25", 2159975, "00:00:04:00")]:
            line = "move 2 " + code
            complete.return_value = {"edit1": line}
            self.assertEqual(ai.direct(request(line, rate=rate, origin=origin)), {"commands": [line]})
        for label in ("00:01:00;00", "00:01:00;01", "00:01:00:02", "00:00:55;00", "00:01:00;30", "24:00:00;00"):
            with self.subTest(label=label), self.assertRaises(ValueError):
                ai.direct(request("move 2 " + label, rate="29.97df", origin=1650))
        self.assertEqual(complete.call_count, 2)

    def test_invalid_targets_and_partial_or_ambiguous_requests_never_reach_model(self, complete):
        for brief in (
            "move cue 3 to 01:02:00:00", "move cue 3 to 00:59:59:29", "move cue 3 to 01:00:00:00",
            "move builds to 01:00:20:12", "snap cue 1 to beats", "delay cues 4-8 by one beat",
            "advance the chorus by 2 frames", "advance the intro by 1 frame", "snap suspense to frames",
            "delay cue 2 by -4 ms", "move drop 0.5 frames earlier", "shift cues 4 to 6 by 2 frames",
            "move drop 2 frames", "delay cue 2 by 2 beats earlier", "snap the drops to beats and fire cue 3",
            "move drop 2 frames earlier, unlink take", "delay cue 2 by 5 ms and enable output",
            "start playback", "shift selected -1 frames\n" * 25,
        ):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        with self.assertRaises(ValueError):
            ai.direct(request("snap selected beat", selected=[]))
        complete.assert_not_called()

    def test_rejects_incomplete_extra_or_invalid_summary_fields(self, complete):
        for key in BASE:
            with self.subTest(missing=key), self.assertRaises(ValueError):
                context = {k: v for k, v in BASE.items() if k != key}
                ai.direct({**request("snap selected beat"), "context": PREFIX + json.dumps(context)})
        for key, bad in [
            ("rate", "59.94"), ("rate", []), ("origin", 2592000), ("origin", -1), ("origin", False),
            ("ripple", "true"), ("linkFx", 0), ("linkTake", 1), ("bpm", 39), ("duration", 90000),
            ("roles", "x"), ("roles", "-" * 513), ("selected", [1]), ("selected", [2, 2]),
            ("selected", [6, 3]), ("selected", [3, 10]), ("selected", [False]), ("path", "Song.wav"),
        ]:
            with self.subTest(field=key), self.assertRaises(ValueError):
                ai.direct(request("snap selected beat", **{key: bad}))
        for raw in ("bad", "[]", '{"ripple":true,' + json.dumps(BASE)[1:]):
            with self.assertRaises(ValueError):
                ai.direct({**request("snap selected beat"), "context": PREFIX + raw})
        complete.assert_not_called()

    def test_model_cannot_introduce_unrequested_actions(self, complete):
        line = "shift build 0.5 beats"
        for bad in (None, [], {}, {"edit1": 3}, {"edit1": line, "edit2": "snap all frame"},
                    {"edit1": line.replace(".", "x")}, {"edit1": line + "\narm output"}):
            complete.return_value = bad
            with self.subTest(response=bad), self.assertRaises(ai.ModelError):
                ai.direct(request("delay builds by half a beat"))


if __name__ == "__main__":
    unittest.main()
