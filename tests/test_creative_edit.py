"""Exercise the local revision protocol without network, models or devices."""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


CURRENT = {
    "colors": ["#CBA581", "#ff8032", "#e1f9ff"], "level": .8, "amount": .45,
    "speed": 1, "spread": .6, "fade": .4, "signal": "bass", "effect": "wash", "blend": "add",
}
REQUEST = {"task": "revision", "brief": "25% dimmer on snare. Keep speed and palette.",
           "count": 8, "current": CURRENT}


class CreativeEditTests(unittest.TestCase):
    @patch.object(ai, "_complete")
    def test_normalized_aperture_and_diffusion(self, complete):
        data = dict(REQUEST, current=dict(CURRENT, iris=.25, frost=.4), brief="Iris to 75%, frost to 0%")
        complete.return_value = {"changes": ["iris 0.75", "frost 0"]}
        self.assertEqual(ai.direct(data)["revision"], {"iris": .75, "frost": 0})
        for wrong in ("iris 75", "frost 1.001", "iris -1"):
            complete.return_value = {"changes": [wrong]}
            with self.assertRaises(ai.ModelError):
                ai.direct(data)

    @patch.object(ai, "HTTPConnection")
    def test_sparse_revision_uses_the_existing_local_model(self, connect):
        expected = {"levelFactor": .75, "signal": "snareOnset"}
        answer = {"changes": ["levelFactor 0.75", "signal snareOnset"]}
        body = json.dumps({"choices": [{"message": {"content": json.dumps(answer)}}]}).encode()
        conn = connect.return_value
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: body)
        self.assertEqual(ai.direct(REQUEST), {"revision": expected, "model": ai.MODEL})
        connect.assert_called_once_with("127.0.0.1", 1234, timeout=60)
        method, path, raw, _ = conn.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        payload = json.loads(raw)
        self.assertEqual(payload["model"], ai.MODEL)
        self.assertEqual(payload["messages"][1]["content"], REQUEST["brief"])
        context = payload["messages"][0]["content"]
        self.assertIn(json.dumps(CURRENT, separators=(",", ":")), context)
        self.assertNotIn(REQUEST["brief"], context)
        schema = payload["response_format"]["json_schema"]
        self.assertEqual(schema["name"], "lighting_revision")
        self.assertFalse(schema["schema"]["additionalProperties"])
        self.assertNotIn("target", schema["schema"]["properties"]["changes"]["items"]["pattern"])

    @patch.object(ai, "_complete")
    def test_untrusted_context_is_rejected_before_inference(self, completion):
        for change in ({"count": True}, {"count": 0}, {"count": 12289}, {"brief": " "},
                       {"brief": "A" * 1601}, {"current": {}}, {"current": []}, {"deep": True},
                       {"model": "another model"}, {"current": dict(CURRENT, mask=["address"])},
                       {"current": dict(CURRENT, levelFactor=2)}, {"current": dict(CURRENT, zoom=66)}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ai.direct(dict(REQUEST, **change))
        completion.assert_not_called()

    @patch.object(ai, "_complete")
    def test_model_cannot_change_targets_or_add_invalid_controls(self, completion):
        for bad in (None, {}, [], {"changes": ["level 0.5"], "target": "rim"}, {"changes": "level 0.5"}):
            with self.subTest(bad=bad), self.assertRaises(ai.ModelError):
                completion.return_value = bad
                ai.direct(REQUEST)
        for changes in ([], ["effect wash", "target rim"], ["enabled False"], ["notes text"], ["mask all"],
                        ["level True"], ["speed NaN"], ["colors #fff #fff #fff"], ["colors #00CCFF"],
                        ["phase 2"], ["level 0.7", "levelFactor 1.2"], ["speed 2", "speedFactor 1.5"],
                        ["fade -1"], ["speedFactor 5"], ["movement unknown"], ["zoom 1"],
                        ["level 0.5", "level 1"], [None], ["amount 0", "speed 1", "level 0", "zoom 3", "phase 0"]):
            with self.subTest(changes=changes), self.assertRaises(ai.ModelError):
                completion.return_value = {"changes": changes}
                ai.direct(REQUEST)

    @patch.object(ai, "_complete")
    def test_zero_values_and_manual_palette_survive(self, completion):
        controls = {"speed": 0, "levelFactor": 0, "fade": 0, "colors": CURRENT["colors"]}
        completion.return_value = {"changes": ["speed 0", "levelFactor 0", "fade 0",
                                               "colors " + " ".join(CURRENT["colors"])]}
        self.assertEqual(ai.direct(REQUEST)["revision"], controls)
