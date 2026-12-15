"""Exercise the real director dispatch with a deterministic model boundary."""
import json
import unittest
from unittest.mock import Mock, patch

from scripts.ai_director import direct, ModelError
from scripts.model_routes import RouteBook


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


def gesture_request():
    return dict(task="gesture_revision", surface="stage", bpm=127.5, brief="Give it a gentler feel.", tracks=[
        dict(index=5, target="pan", zone="truss", keys=17, min=11.2, max=80, meanMix=83.5, seconds=12),
        dict(index=3, target="hue", zone="wings", keys=390, min=-170, max=178, meanMix=100, seconds=16.45)])


def edit(index, **fields):
    return {**dict(index=index, strength=100, smooth=0, shift=0, snap=0, offset=0), **fields}


class GestureRevision(unittest.TestCase):
    def test_only_summaries_and_selected_indices(self):
        model = Mock(return_value={"edits": [edit(3), edit(5, smooth=31)]})
        result = direct(gesture_request(), complete=model, override="local-test")
        self.assertEqual(result, {"edits": [edit(5, smooth=31), edit(3)]})
        payload = model.call_args.args[0]
        self.assertEqual(payload["model"], "local-test")
        request = gesture_request()
        request.pop("task")
        self.assertEqual(json.loads(payload["messages"][1]["content"]), request)
        schema = payload["response_format"]["json_schema"]["schema"]["properties"]["edits"]
        self.assertEqual((schema["minItems"], schema["maxItems"]), (2, 2))
        self.assertEqual(schema["items"]["properties"]["index"]["enum"], [5, 3])
        self.assertFalse(schema["items"]["additionalProperties"])

    def test_request_validation_precedes_all_providers(self):
        req = gesture_request()
        model = Mock()
        for invalid in ({"brief": ""}, {"brief": " "}, {"brief": "x" * 601}, {"brief": []},
                        {"surface": "wall"}, {"surface": {}}, {"tracks": []}, {"tracks": [None]},
                        {"tracks": req["tracks"] * 9}, {"bpm": 401}, {"bpm": float("nan")},
                        {"bpm": 19}, {"bpm": True}, {"bpm": None}, {"url": "unused"}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                direct({**req, **invalid}, complete=model)
        a, b = req["tracks"]
        for invalid in ({"target": "mix"}, {"target": "laser"}, {"zone": "unknown"}, {"index": -1},
                        {"index": 16}, {"index": True}, {"index": b["index"]}, {"keys": [0, 1]},
                        {"keys": 120001}, {"keys": 1}, {"keys": 5.5}, {"min": -1}, {"min": 81},
                        {"max": float("inf")}, {"max": 101}, {"meanMix": -2}, {"meanMix": 101},
                        {"seconds": -1}, {"seconds": 86401}, {"keyframes": [1, 2]}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                direct(dict(req, tracks=[{**a, **invalid}, b]), complete=model)
        model.assert_not_called()

    def test_reject_incomplete_extra_neutral_or_invalid_model_edits(self):
        good = edit(5, smooth=30)
        second = edit(3)
        for invalid in (None, {}, {"edits": []}, {"edits": [good]}, {"edits": [edit(5), second]},
                        {"edits": [good, second, second]}, {"edits": [good, second], "command": "go"},
                        *({"edits": [good, bad]} for bad in (None, {}, edit(5), edit(1), edit(True),
                            edit(3.0), edit(3, strength=151), edit(3, smooth=-1), edit(3, shift=1001),
                            edit(3, offset=-101), edit(3, shift=0.0), edit(3, snap=True), edit(3, snap=101),
                            edit(3, device="unknown"), edit(3, strength=0.1)))):
            with self.subTest(invalid=invalid), self.assertRaises(ModelError):
                direct(gesture_request(), complete=Mock(return_value=invalid))

    def test_preserve_explicit_values_and_neutral_defaults(self):
        # A valid but inaccurate response must not invert explicit delay values.
        model = Mock(return_value={"edits": [edit(5, strength=83, shift=-160), edit(3, shift=25)]})
        for phrase, changes in (
            ("Smooth 50%, shift 80 ms earlier and make it 25% softer", dict(smooth=50, shift=-80, strength=75)),
            ("Set strength to 125%, snap 60% and delay 95 ms", dict(strength=125, snap=60, shift=95)),
            ("Advance 60ms, smooth by 20 percent", dict(shift=-60, smooth=20)),
            ("Soften both tracks by 25%, then push 45 ms later", dict(strength=75, shift=45)),
            ("Offset +5 points", dict(offset=5)),
            ("Smooth this 60% and shift it 80 ms earlier", dict(smooth=60, shift=-80)),
        ):
            with self.subTest(phrase=phrase):
                result = direct(dict(gesture_request(), brief=phrase), complete=model)
                self.assertEqual(result["edits"], [edit(5, **changes), edit(3, **changes)])
        phrase = "Smooth the pan 40%, delay it by 160ms. Move hue up 25 degrees."
        result = direct(dict(gesture_request(), brief=phrase), complete=model)
        self.assertEqual(result["edits"], [edit(5, smooth=40, shift=160), edit(3, offset=25)])
        model.reset_mock()
        for phrase in ("Snap 101%", "Shift 1001ms", "Smooth 30% and smooth 40%"):
            with self.assertRaises(ValueError):
                direct(dict(gesture_request(), brief=phrase), complete=model)
        model.assert_not_called()

    def test_wall_full_bank_and_extremes(self):
        track = dict(index=0, target="composition", zone="all", keys=2, min=0, max=100, seconds=86400, meanMix=0)
        req = dict(gesture_request(), surface="wall", tracks=[dict(track, index=i) for i in range(16)])
        data = {"edits": [edit(i, strength=150, smooth=100, snap=100, shift=-1000, offset=100)
                          for i in range(16)]}
        self.assertEqual(direct(req, complete=Mock(return_value=data)), data)
        with self.assertRaises(ValueError):
            direct(dict(req, tracks=[dict(track, zone="floor")]), complete=Mock())

    def test_routed_fallback_revalidates_indices(self):
        routes = RouteBook()
        handle = routes.configure({"action": "select", "choices": [
            dict(provider="lmstudio", model="primary"), dict(provider="lmstudio", model="backup")]})
        valid = {"edits": [edit(5, shift=60), edit(3)]}
        with patch("scripts.model_routes.api.complete", side_effect=[
            {"edits": [edit(4, smooth=50), edit(3)]}, valid
        ]) as provider:
            response = routes.request(dict(route=handle["route"], input=gesture_request()), direct, ModelError)
        self.assertTrue(response["fallback"])
        self.assertEqual(response["used"]["model"], "backup")
        self.assertEqual(response["result"], valid)
        self.assertEqual(provider.call_count, 2)
