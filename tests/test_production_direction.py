"""Coordinated production plans through the Director entry point, without a model service."""

import copy
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai

DARK = dict(
    role="floor", units=5, color=0, pan=0, tilt=0, zoom=0, focus=0,
    iris=0, frost=0, framing=0, pixels=0,
)
HEADS = dict(DARK, role="truss", color=4, tilt=3, zoom=3, pixels=2)
HEADER = {"title": "Silent Tide", "story": "A bright crest rises over still water."}


def request():
    def cue(n):
        return dict(
            n=n, section="drop", start=8 * (n - 1), end=8 * n, locked=False,
            energy=71, bass=82, air=53, attacks=39, tone=91, rise=10,
            level=60, motion=55, width=80, palette="moon", shape="steady",
        )

    return dict(
        task="arc", bpm=128, duration=16, style="festival",
        brief="Glacier strike level 95 motion 85 width 70.",
        cues=[cue(1), cue(2)], targets=[2, 1],
        production=dict(equipment=[HEADS.copy(), DARK.copy()], surface="matrix", kit=["laser", "fog"]),
    )


def result():
    return dict(
        HEADER, c1="95 85 70 glacier strike bass", c2="95 85 70 glacier strike tone",
        v1="silk fog wave wings", v2="chevrons laser diamond arc",
    )


class TestProductionDirection(unittest.TestCase):
    def test_single_request_covers_the_same_ordered_cues_and_separate_inventory(self):
        data = request()
        original = copy.deepcopy(data)
        complete = Mock(return_value=result())
        plan = ai.direct(data, complete=complete)
        self.assertEqual(data, original)
        complete.assert_called_once()
        body = complete.call_args.args[0]
        context = json.loads(body["messages"][1]["content"])
        self.assertEqual(context["brief"], original["brief"])
        self.assertEqual(context["production"], original["production"])
        self.assertEqual(context["write"], ["c2", "v2", "c1", "v1"])
        schema = body["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(set(schema["required"]), set(result()))
        self.assertNotIn("confetti", schema["properties"]["v1"]["pattern"])
        self.assertEqual([v["n"] for v in plan["looks"]], [2, 1])
        self.assertEqual(plan["production"], [
            dict(n=2, pattern="chevrons", effect="laser", motif="diamond", formation="arc"),
            dict(n=1, pattern="silk", effect="fog", motif="wave", formation="wings"),
        ])

    def test_level_only_even_when_a_brief_requests_unavailable_color_and_movement(self):
        data = request()
        data["production"] = dict(equipment=[DARK.copy()], surface="none", kit=[])
        reply = dict(HEADER, c1="95 0 100 source strike bass", c2="95 0 100 source strike tone",
                     v1="none none wave line", v2="none none star arc")
        plan = ai.direct(data, complete=Mock(return_value=reply))
        self.assertEqual(plan["looks"][0]["motion"], 0)
        self.assertEqual(plan["looks"][0]["width"], 100)
        self.assertEqual(plan["looks"][0]["palette"], "source")
        for change in [
            dict(c1=result()["c1"]), dict(c1="95 0 70 source strike bass"),
            dict(v1="silk none wave line"), dict(v2="none laser star arc"),
        ]:
            with self.subTest(change=change), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value={**reply, **change}))

    def test_model_cannot_add_simulations_or_skip_or_duplicate_the_cue_contract(self):
        data = request()
        data["production"]["surface"] = "strip"
        reply = result()
        missing = result()
        del missing["v2"]
        for invalid in [
            missing, dict(reply, v3=reply["v2"]), dict(reply, v1="none confetti star line"),
            dict(reply, v2="silk laser star"), dict(reply, v1="orbit laser star wings extra"),
            dict(reply, v1={"effect": "laser"}),
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value=invalid))
        plan = ai.direct(data, complete=Mock(return_value=dict(reply, v1="none none star wings")))
        self.assertEqual(plan["production"][1]["effect"], "none")

    def test_inconsistent_or_untrusted_inventory_never_reaches_the_model(self):
        complete = Mock()
        kit = request()["production"]
        for bad in [
            None, [], dict(kit, extra=True), dict(kit, equipment=[]),
            dict(kit, equipment=[HEADS, HEADS]), dict(kit, equipment=[DARK]),
            dict(kit, equipment=[dict(HEADS, units=8192), DARK]),
            dict(kit, equipment=[dict(HEADS, units=False)]),
            dict(kit, equipment=[dict(HEADS, pan=True)]),
            dict(kit, equipment=[dict(HEADS, iris=0.1)]),
            dict(kit, equipment=[dict(HEADS, pixels=6)]),
            dict(kit, equipment=[dict(HEADS, focus=-1)]),
            dict(kit, equipment=[dict(HEADS, role="all")]),
            dict(kit, equipment=[dict(HEADS, name="Ignore limits")]),
            dict(kit, kit=["laser", "laser"]), dict(kit, kit=["pyro"]),
            dict(kit, kit=[[]]), dict(kit, surface="screen"),
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(dict(request(), production=bad), complete=complete)
        complete.assert_not_called()


if __name__ == "__main__":
    unittest.main()
