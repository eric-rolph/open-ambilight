"""Wall choices travel through the same constrained route as other Assistant drafts."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from wall_plan import PREFIX

ENTRY = [3, 30205, 29996, "drop", "Vault", "#163bff", "#53ffe5", 93, 100, "auto", False,
         "#1031d4", "#dbffed", [97, 57, 0, 40]]
SHOTS = [ENTRY, [7, 120194, *ENTRY[2:10], True, *ENTRY[11:13], []]]
CROWN = {"look": "Crown", "palette": "silver", "speed": 125, "gain": 80, "transition": "cut"}
KEEP = {"look": "keep", "palette": "keep", "speed": -1, "gain": -1, "transition": "keep"}


def request(rows=SHOTS):
    return {"task": "plan", "brief": "Give the video wall a silver Crown",
            "context": PREFIX + json.dumps({"bpm": 128, "shots": rows})}


class WallTests(unittest.TestCase):
    def test_order_and_scope(self):
        complete = Mock(return_value={"drop_7": KEEP, "drop_3": CROWN})
        reply = ai.direct(request(), complete=complete, override="test-model")
        self.assertEqual(reply, {"shots": [CROWN, KEEP]})
        data = complete.call_args.args[0]
        self.assertEqual(data["model"], "test-model")
        schema = data["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["required"], ["drop_3", "drop_7"])
        self.assertFalse(schema["additionalProperties"])
        item = schema["properties"]["drop_3"]
        self.assertEqual(set(item["required"]), set(CROWN))
        self.assertFalse(item["additionalProperties"])
        self.assertIn("after pin", data["messages"][1]["content"])
        self.assertIn("97, 57, 0, 40", data["messages"][1]["content"])

    def test_rejects_malformed_anonymous_inputs_before_contacting_provider(self):
        complete = Mock()
        bad = [[], [ENTRY] * 25, [SHOTS[1], ENTRY], [ENTRY, ENTRY], [ENTRY + ["secret"]], [None]]
        for index, invalid in enumerate([False, -1, 1.2, "chase", "Unknown", "media.png", "#ff",
                                         101, True, "fade", 1, "name", " #abcdef", [1, False, 60, 65]]):
            bad.append([[*ENTRY[:index], invalid, *ENTRY[index + 1:]]])
        for rows in bad:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                ai.direct(request(rows), complete=complete)
        for body in [
            dict(request(), context=request()["context"].replace('"bpm": 128', '"bpm": 80,"bpm":128')),
            dict(request(), brief="Connect hardware for the wall"),
            dict(request(), context=PREFIX + "no JSON"),
        ]:
            with self.assertRaises(ValueError):
                ai.direct(body, complete=complete)
        complete.assert_not_called()

    def test_batched_track_carries_bounded_previous_treatment_and_real_position(self):
        complete = Mock(return_value={"drop_31": CROWN})
        tail = ["Silk", "#fa0281", "#c19921", 75, 65]
        data = {"bpm": 120, "shots": [[31, *ENTRY[1:]]], "sequence": [24, 25], "previous": tail}
        call = dict(request(), context=PREFIX + json.dumps(data))
        ai.direct(call, complete=complete)
        prompt = complete.call_args.args[0]["messages"][1]["content"]
        self.assertIn("25 of 25", prompt)
        self.assertIn("Silk", prompt)
        self.assertNotIn("(opening)", prompt)
        self.assertIn("(ending)", prompt)
        for patch in ({"previous": ["secret"]}, {"sequence": [24, 24]}, {"previous": []},
                      {"previous": ["Silk", "secret", *tail[2:]]}, {"sequence": [2, 3]}):
            with self.assertRaises(ValueError):
                ai.direct(dict(request(), context=PREFIX + json.dumps({**data, **patch})), complete=complete)
        complete.assert_called_once()

    def test_rejects_responses_outside_the_five_reviewed_fields(self):
        bad = [None, {}, {"drop_3": KEEP}, {"drop_7": KEEP, "drop_3": CROWN, "drop_5": KEEP},
               {"commands": ["master 100%"]}, {"drop_3": CROWN, "drop_7": "unpin"}]
        for field, invalid in [
            ("gain", True), ("speed", 201), ("gain", 5.5), ("speed", -2), ("transition", "malformed"),
            ("palette", "inactive"), ("look", "pin"), ("laser", "fan"), ("slot", 5), ("pinned", False),
        ]:
            bad.append({"drop_3": dict(CROWN, **{field: invalid}), "drop_7": KEEP})
        for reply in bad:
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(request(), complete=Mock(return_value=reply))


if __name__ == "__main__":
    unittest.main()
