"""Coordinated production plans through the Director entry point, without a model service."""

import copy
import json
import shutil
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
import check_production_direction as probe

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


def story_request():
    data = request()
    data['production'].update(
        optics=dict(texture=2, fan=1, halo=0, clear=0),
        story=[dict(n=1, role="withhold", target=10, anchor=0, accent=0.2),
               dict(n=2, role="impact", target=96, anchor=1, accent=8.15)],
    )
    return data


def story_result():
    return dict(result(), v1="silk fog wave wings inherit", v2="chevrons laser diamond arc fan")


class TestProductionDirection(unittest.TestCase):
    def test_story_changes_contrast_even_on_two_identical_drops_and_preserves_explicit_values(self):
        data = story_request()
        copy_before = copy.deepcopy(data)
        complete = Mock(return_value=story_result())
        plan = ai.direct(data, complete=complete)
        self.assertEqual(data, copy_before)
        self.assertEqual([r["optic"] for r in plan["production"]], ["fan", "inherit"])
        self.assertEqual([r["level"] for r in plan["looks"]], [95, 95])
        body = complete.call_args.args[0]
        context = json.loads(body["messages"][1]["content"])["production"]
        self.assertEqual(context["story"], [[1, "withhold", 10, 0, 0.2], [2, "impact", 96, 1, 8.15]])
        self.assertIn("halo", body["messages"][0]["content"])
        schema = body["response_format"]["json_schema"]["schema"]["properties"]
        self.assertNotIn("halo", schema["v2"]["pattern"])
        self.assertNotIn("clear", schema["v2"]["pattern"])
        self.assertIn("texture", schema["v2"]["pattern"])
        data["brief"] = "Make a story in glacier. Cue 2 optical fan."
        with self.assertRaises(ai.ModelError):
            ai.direct(data, complete=complete)
        schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]
        self.assertRegex("12 10 20 glacier fall tone", schema["c1"]["pattern"])
        self.assertNotRegex("95 65 70 glacier strike bass", schema["c1"]["pattern"])
        self.assertRegex("95 65 70 glacier strike bass", schema["c2"]["pattern"])
        self.assertTrue(schema["v2"]["pattern"].endswith(" fan$"))

    def test_reprises_are_restricted_to_specific_prior_anchors(self):
        data = story_request()
        data["targets"] = [2]
        data["cues"][0]["palette"] = "jade"
        data["brief"] = "Develop an original story with one colorful return."
        data["production"]["reprises"] = [dict(n=1, pattern="facets", optic="texture")]
        complete = Mock(return_value=dict(HEADER, c2="95 65 70 jade strike bass", v2="none none wave arc fan"))
        ai.direct(data,complete=complete)
        payload = json.loads(complete.call_args.args[0]["messages"][1]["content"])
        self.assertEqual(payload["production"]["reprises"], [[1, "facets", "texture"]])
        for bad in [dict(n=2),dict(n=True),dict(unknown="label"),dict(pattern="unknown"),dict(optic="halo")]:
            other = copy.deepcopy(data)
            other["production"]["reprises"][0].update(bad)
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                ai.direct(other,complete=complete)
        complete.assert_called_once()

    def test_story_contract_rejects_unavailable_optics_missing_intent_and_unsafe_commands(self):
        data = story_request()
        for insert in ["", " halo", " clear", " macro8", " texture 100", " __proto__", " fan  ", " HALO"]:
            bad = dict(story_result(), v1="silk fog wave wings"+insert)
            with self.subTest(insert=insert), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value=bad))
        data["production"]["optics"] = dict.fromkeys(data["production"]["optics"], 0)
        with self.assertRaises(ai.ModelError):
            ai.direct(data, complete=Mock(return_value=story_result()))
        complete = Mock(return_value=dict(story_result(),v2="none none wave wings inherit"))
        ai.direct(data,complete=complete)
        p = complete.call_args.args[0]['response_format']['json_schema']['schema']['properties']
        self.assertTrue(p["v1"]["pattern"].endswith(" inherit$"))

    def test_bad_story_or_capabilities_do_not_reach_the_provider(self):
        data = story_request()
        complete = Mock()
        prod = data["production"]
        for bad in [dict(optics=None),dict(optics={"fan":1}),dict(optics=dict(prod["optics"],fan=True)),
                    dict(optics=dict(prod["optics"],fan=11)),dict(optics=dict(prod["optics"],raw=12)),
                    dict(story=[]), dict(story=None), dict(story=prod["story"][:1])]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(dict(data, production={**prod, **bad}),complete=complete)
        for bad in [dict(n=True),dict(n=2),dict(role="CUE 2"),dict(role=[]),dict(extra="label"),
                    dict(target=-1),dict(target=1.1),dict(anchor=1),dict(anchor=False),dict(accent=8),
                    dict(accent=-0.5), dict(accent=float("nan")),dict(accent=True)]:
            other = copy.deepcopy(data)
            other["production"]["story"][0].update(bad)
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(other,complete=complete)
        for brief in ["Cue 2 optical macro1", "Cue 0 optical fan", "Cue 1 optical halo", "Cue 1 optical fan; Cue 1 optical texture"]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(dict(data,brief=brief),complete=complete)
        complete.assert_not_called()

    @patch.object(probe.model_routes.api, "models", return_value=[])
    @patch.object(probe.model_routes.api, "complete")
    def test_local_probe_requires_an_installed_model(self, complete, discover):
        with self.assertRaisesRegex(ValueError, "local catalog"):
            probe.check("lmstudio", "absent")
        complete.assert_not_called()

    @unittest.skipUnless(shutil.which("node") and (probe.ROOT / "node_modules/jiti").exists(), "requires npm ci")
    @patch.object(probe.model_routes.api, "models", return_value=["local-model"])
    @patch.object(probe.model_routes.api, "complete")
    def test_local_probe_crosses_ts_python_and_back_without_credential_or_output(self, complete, discover):
        complete.return_value = dict(HEADER,c1="15 5 20 moon fall energy",c2="92 95 88 prism strike bass",
                                     c3="40 10 44 orchid breathe rise",v1="silk fog wave line inherit",
                                     v2="facets none star wings fan",v3="orbit none diamond arc inherit")
        report = probe.check("lmstudio","local-model")
        self.assertEqual(report["optics"],["inherit","fan","inherit"])
        self.assertEqual(report["levels"],[15,92,40])
        self.assertTrue(report["patchValid"])
        complete.assert_called_once()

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
