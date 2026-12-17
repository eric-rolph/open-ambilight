import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def brief():
    return dict(task="transfers", brief="Keep the opening near. Trade the drop.", source="analysis",
                positions={"2": [1, 0, 0], "3": [2, 0, 0]},
                passages=[dict(key="r1", control="fixedGobo", fixed=True, fixtures=[2],
                               spans=[dict(playback=0, start=1, end=3, scene="intro", strength=25)]),
                          dict(key="r2", control="fixedGobo", fixed=False, fixtures=[2, 3],
                               spans=[dict(playback=0, start=10, end=11, scene="drop", strength=95),
                                      dict(playback=7, start=1, end=3)])])


def beam():
    return dict(task="beam_target", brief="  Aim at centre stage. Keep the original width.  ",
                width=18, depth=12.5, canSize=True,
                original=dict(x=4.2, depth=3, diameter=2.25),
                current=dict(x=0, depth=12.5, diameter=0))


class BeamTargetTest(unittest.TestCase):
    def test_model_receives_only_trimmed_brief_and_geometry(self):
        data = beam()
        target = dict(x=9, depth=6.25, diameter=2.25)
        complete = Mock(return_value=target)
        result = ai.direct(data, complete=complete, override="local/test")
        self.assertEqual(result, {**target, "model": "local/test"})
        self.assertEqual(data, beam())
        self.assertNotIn("model", target)
        payload = complete.call_args.args[0]
        self.assertEqual(payload["model"], "local/test")
        context = json.loads(payload["messages"][-1]["content"])
        self.assertEqual(context, {**{k: v for k, v in data.items() if k != "task"},
                                   "brief": data["brief"].strip()})
        spec = payload["response_format"]["json_schema"]
        self.assertTrue(spec["strict"])
        schema = spec["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["x", "depth", "diameter"])
        self.assertEqual(schema["properties"], {
            "x": {"type": "number", "minimum": 0, "maximum": 18},
            "depth": {"type": "number", "minimum": 0, "maximum": 12.5},
            "diameter": {"type": "number", "minimum": 0},
        })

    def test_timed_width_constrains_one_mark_and_rejects_unreachable_targets(self):
        data = beam()
        data["current"]["diameter"] = 1.25
        data["lens"] = dict(secondsFromGo=0.65, limitDegPerSecond=20, minDiameter=1.2, maxDiameter=1.35)
        ok = dict(data["current"], diameter=1.26)
        complete = Mock(return_value=ok)
        self.assertEqual(ai.direct(data, complete=complete)["diameter"], 1.26)
        moved = ai.direct(data, complete=Mock(return_value=dict(ok, x=0, depth=0)))
        self.assertEqual({k: moved[k] for k in ok}, ok)
        payload = complete.call_args.args[0]
        schema = payload["response_format"]["json_schema"]["schema"]["properties"]
        self.assertEqual(schema["diameter"], dict(type="number", minimum=1.2, maximum=1.35))
        self.assertEqual(schema["x"]["enum"], [0])
        self.assertEqual(schema["depth"]["enum"], [12.5])
        self.assertEqual(json.loads(payload["messages"][-1]["content"])["lens"], data["lens"])
        for bad in (1.19, 1.351, 0):
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value=dict(ok, diameter=bad)))
        for edit in [dict(maxDiameter=1.21), dict(minDiameter=1.27), dict(limitDegPerSecond=True),
                     dict(limitDegPerSecond=3601), dict(secondsFromGo=-1), dict(extra=0)]:
            complete.reset_mock()
            with self.assertRaises(ValueError):
                ai.direct(dict(data, lens=dict(data["lens"], **edit)), complete=complete)
            complete.assert_not_called()

    def test_position_only_mode_forces_follow_cue_even_on_a_prior_width_hold(self):
        data = {**beam(), "canSize": False, "current": beam()["original"], "brief": "x" * 600}
        edge = dict(x=18, depth=0, diameter=0)
        complete = Mock(return_value=edge)
        self.assertEqual(ai.direct(data, complete=complete), {**edge, "model": ai.MODEL})
        schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["diameter"]["enum"], [0])
        for n in [0.00001, 2, False, None]:
            with self.subTest(diameter=n), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value={**edge, "diameter": n}))

    def test_bad_geometry_or_scope_stops_before_model_call(self):
        data = beam()
        bad = [{k: v for k, v in data.items() if k != omit} for omit in data if omit != "task"]
        bad.extend({**data, k: v} for k, v in [
            ("brief", " \n"), ("brief", "x" * 601), ("brief", 1), ("width", 0),
            ("depth", -1), ("canSize", 1), ("width", True), ("depth", float("inf")),
            ("width", float("nan")), ("show", "private"), ("model", "override"),
            ("original", {}), ("current", None),
            ("original", {**data["original"], "diameter": 0}),
        ])
        for key in ("original", "current"):
            bad.extend({**data, key: {**data[key], k: v}} for k, v in [
                ("x", -0.01), ("x", 19), ("depth", 12.51), ("depth", False),
                ("x", "4"), ("depth", float("nan")), ("diameter", float("inf")),
                ("diameter", -1), ("diameter", True), ("fixture", "private"),
            ])
        complete = Mock()
        for item in bad:
            with self.subTest(item=item), self.assertRaises(ValueError):
                ai.direct(item, complete=complete)
        complete.assert_not_called()

    def test_response_is_rechecked_even_when_provider_ignores_schema(self):
        target = beam()["current"]
        bad = [None, [], {}, {"x": 2, "depth": 0}, {**target, "model": "untrusted"},
               {**target, "commands": ["go"]}]
        bad.extend({**target, k: v} for k, v in [
            ("x", -1), ("x", 19), ("depth", 12.51), ("depth", False),
            ("x", "3"), ("depth", float("nan")), ("diameter", -1),
            ("diameter", float("inf")), ("diameter", True),
        ])
        for reply in bad:
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(beam(), complete=Mock(return_value=reply))


class TransferTest(unittest.TestCase):
    def test_aperture_and_diffusion_transfers_only_offer_named_receivers(self):
        data = brief()
        data["passages"][0]["control"] = "iris"
        data["passages"][1]["control"] = "frost"
        complete = Mock(return_value={"r2": 2})
        self.assertEqual(ai.direct(data, complete=complete), {"r2": 2})
        payload = complete.call_args.args[0]
        self.assertIn("r1 iris", payload["messages"][-1]["content"])
        self.assertIn("r2 frost", payload["messages"][-1]["content"])
        self.assertEqual(payload["response_format"]["json_schema"]["schema"]["required"], ["r2"])
        for control in ("iris 80%", "cell:1:frost", "zoom\niris", "frost1"):
            data["passages"][1]["control"] = control
            with self.subTest(control=control), self.assertRaises(ValueError):
                ai.direct(data, complete=complete)
        complete.assert_called_once()

    def test_constrained_request(self):
        complete = Mock(return_value={"r2": 3})
        self.assertEqual(ai.direct(brief(), complete=complete, override="local"), {"r2": 3})
        payload = complete.call_args.args[0]
        self.assertEqual(payload["model"], "local")
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"], {"r2": {"type": "integer", "enum": [2, 3]}})
        self.assertEqual(schema["required"], ["r2"])
        self.assertFalse(schema["additionalProperties"])

    def test_incompatible_or_overreaching_reply(self):
        for reply in (None, {}, {"r1": 2, "r2": 3}, {"r2": 1}, {"r2": "2"}, {"r2": 2.0},
                      {"r2": True}, {"r2": 3, "enabled": True}):
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(brief(), complete=lambda _: reply)

    def test_bad_context_never_leaves_the_director(self):
        complete = Mock()
        for key, value in (("fixtures", []), ("fixtures", [2, 2]), ("fixtures", [4]), ("fixed", 0),
                           ("control", "pan\n"), ("key", "r1"), ("name", "embedded"),
                           ("spans", [None]), ("spans", [{"playback": 0}])):
            data = brief()
            data["passages"][1][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                ai.direct(data, complete=complete)
        for key, value in (("positions", {"2": [0, 0, float("nan")]}), ("brief", " "),
                           ("source", "unknown"), ("show", "private"), ("passages", [])):
            with self.subTest(key=key), self.assertRaises(ValueError):
                ai.direct({**brief(), key: value}, complete=complete)
        complete.assert_not_called()


if __name__ == "__main__":
    unittest.main()
