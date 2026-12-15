"""Exercise the real director dispatch with a deterministic model boundary."""
import json
import unittest
from unittest.mock import Mock

from scripts.ai_director import direct, ModelError


def request():
    return dict(task="signals", surface="stage", zones=["all", "truss"], directions=[
        dict(phrase="hand height changes overhead zoom from 20 to 65 percent",
             locked=dict(source="y", secondary="none", target="zoom", zone="truss",
                         low=20, high=65, shape="follow", number=1)),
        dict(phrase="use the audience to accent the kick", locked={})])


def reply():
    return dict(r1=dict(attack=80, release=680),
                r2=dict(source="kick", secondary="osc", target="gain", zone="all",
                        shape="pulse", number=1, low=25, high=95, attack=45, release=360))


class SignalPlan(unittest.TestCase):
    def test_model_sees_only_requested_fields(self):
        model = Mock(return_value=reply())
        result = direct(request(), complete=model, override="test-local")
        payload = model.call_args.args[0]
        self.assertEqual(payload["model"], "test-local")
        content = json.loads(payload["messages"][1]["content"])
        self.assertEqual(set(content), {"surface", "directions", "targets", "zones"})
        self.assertNotIn("mix", content["targets"])
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["r1"]["required"], ["attack", "release"])
        self.assertEqual(result["mappings"][0], {**request()["directions"][0]["locked"], **reply()["r1"]})
        self.assertEqual(result["mappings"][1]["secondary"], "osc")

    def test_refuse_extra_or_disallowed_inputs_before_model_request(self):
        model = Mock()
        for patch in ({"url": "ignored"}, {"zones": ["all", "unknown"]}, {"surface": "wall"},
                      {"directions": request()["directions"] * 5}, {"directions": []},
                      {"directions": [dict(phrase="test", locked={"target": "mix"})]},
                      {"directions": [dict(phrase="test", locked={"number": False})]},
                      {"directions": [dict(phrase="a" * 801, locked={})]}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                direct({**request(), **patch}, complete=model)
        model.assert_not_called()

    def test_reject_extra_responses_and_flat_or_unsupported_routing(self):
        for invalid in (None, {}, {**reply(), "r3": {}}, {**reply(), "r1": {"target": "gain"}},
                        *({**reply(), "r2": {**reply()["r2"], **patch}} for patch in (
                            {"zone": "floor"}, {"target": "composition"}, {"source": "touchpad"},
                            {"secondary": "kick"}, {"number": True}, {"release": -1}, {"shape": "fire"},
                            {"target": "laser"}, {"low": -5}, {"high": 25}, {"url": "ignored"}))):
            with self.subTest(result=invalid), self.assertRaises(ModelError):
                direct(request(), complete=Mock(return_value=invalid))

    def test_unavailable_provider_is_not_a_successful_draft(self):
        with self.assertRaises(ModelError):
            direct(request(), complete=Mock(side_effect=ModelError("unavailable")))
