"""Exercise the real Director entry point with deterministic constrained responses."""

import copy
import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from arc_plan import (
    CONTROLS,
    PALETTES,
    SHAPES,
    STYLES,
    _directions,
    _palettes,
    _validate,
)


def row(n, role):
    return {
        "n": n,
        "section": role,
        "start": (n - 1) * 8,
        "end": n * 8,
        "locked": False,
        "energy": 71,
        "bass": 82,
        "air": 53,
        "attacks": 39,
        "tone": 91,
        "rise": 10,
        "level": 60,
        "motion": 55,
        "width": 80,
        "palette": "moon",
        "shape": "steady",
    }


def request(brief="Design a journey into the eclipse", targets=None):
    cues = [
        row(i, s)
        for i, s in enumerate(
            [
                "intro",
                "build",
                "suspense",
                "drop",
                "breakdown",
                "drop",
                "finale",
                "outro",
            ],
            1,
        )
    ]
    cues[6]["repeat"] = 4
    return {
        "task": "arc",
        "brief": brief,
        "bpm": 128,
        "duration": 64,
        "style": "festival",
        "cues": cues,
        "targets": [1, 2, 3, 4, 5, 6, 7, 8] if targets is None else targets,
    }


def directions(brief):
    r = request(brief)
    return _directions(r, _validate(r))


TITLE = {"title": "Crystal Tide", "story": "A cold horizon opens into a burst of gold."}


@patch.object(ai, "_complete")
class TestArcPlan(unittest.TestCase):
    def test_direct_only_edits_targets_in_order(self, complete):
        r = request(
            "First drop glacier strike level 95 motion 85 width 70. Last drop gold echo.",
            [7, 4],
        )
        r["cues"][1]["locked"] = True
        before = copy.deepcopy(r)
        complete.return_value = {
            **TITLE,
            "c4": "95 85 70 glacier strike bass",
            "c7": "60 55 80 gold echo repeat",
        }
        result = ai.direct(r)
        self.assertEqual(r, before)
        self.assertEqual(set(result), {"title", "story", "looks"})
        self.assertEqual([x["n"] for x in result["looks"]], [7, 4])
        first, last = result["looks"][1], result["looks"][0]
        self.assertEqual(
            [first[k] for k in CONTROLS], [95, 85, 70, "glacier", "strike"]
        )
        self.assertIn("82%", first["reason"])
        self.assertIn("Cue 4", last["reason"])
        self.assertEqual(len(complete.call_args_list), 1)
        body = complete.call_args.args[0]
        self.assertEqual(body["model"], ai.MODEL)
        self.assertNotIn("tools", body)
        schema = body["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(set(schema["required"]), {"c7", "c4", "title", "story"})
        self.assertIn("original names", body["messages"][0]["content"])
        prompt = json.loads(body["messages"][1]["content"])
        self.assertEqual(prompt["brief"], r["brief"])
        self.assertEqual(len(prompt["song"]), 8)
        self.assertEqual(prompt["write"], ["c7", "c4"])

    def test_direct_rejects_bad_context_before_model(self, complete):
        for updates in [
            {"targets": []},
            {"targets": [False]},
            {"targets": [1, 1]},
            {"targets": [9]},
            {"targets": None},
            {"targets": list(range(1, 18))},
            {"targets": [[1]]},
            {"cues": []},
            {"cues": [row(i, "other") for i in range(1, 50)]},
            {"style": []},
            {"style": "rock"},
            {"bpm": True},
            {"duration": float("nan")},
            {"duration": 10},
            {"brief": "   "},
            {"brief": "a" * 1601},
            {"brief": None},
            {"brief": "bad\0control"},
            {"track": "private"},
        ]:
            with self.subTest(keys=list(updates)), self.assertRaises(ValueError):
                ai.direct({**request(), **updates})
        for changes in [
            {"n": 1},
            {"n": False},
            {"n": 513},
            {"start": 7.9},
            {"end": 8},
            {"end": 17},
            {"start": float("nan")},
            {"locked": True},
            {"locked": 1},
            {"energy": -1},
            {"motion": 1.5},
            {"air": True},
            {"rise": -101},
            {"width": 101},
            {"palette": "unknown"},
            {"section": "silence"},
            {"shape": "random"},
            {"repeat": 2},
            {"repeat": True},
            {"repeat": 0},
            {"path": "C:/private.wav"},
        ]:
            r = request()
            r["cues"][1].update(changes)
            with self.subTest(row=changes), self.assertRaises(ValueError):
                ai.direct(r)
        complete.assert_not_called()

    def test_independent_output_validation_including_changed_numbers_and_evidence(
        self, complete
    ):
        r = request("Set motion to 40%, keep colors", [4])
        valid = {**TITLE, "c4": "60 40 80 moon steady tone"}
        for changes in [
            {"c4": "60 41 80 moon steady tone"},
            {"c4": "60 40 80 rose steady tone"},
            {"c4": "60 40 80 moon steady repeat"},
            {"c4": "60 40 80 moon steady tone\nc8"},
            {"c4": None},
            {"c4": "101 40 80 moon steady tone"},
            {"c2": valid["c4"]},
            {"title": "<unsafe>"},
            {"story": "x" * 190},
            {"story": False},
        ]:
            complete.return_value = {**valid, **changes}
            with self.subTest(changes=changes), self.assertRaises(ai.ModelError):
                ai.direct(r)
        for incomplete in [None, {}, [], TITLE]:
            complete.return_value = incomplete
            with self.assertRaises(ai.ModelError):
                ai.direct(r)

    def test_timing_and_energy_change_the_creative_constraints(self, complete):
        r = request(targets=[3, 4])
        r["cues"][2].update(energy=3, bass=5, rise=-60)
        r["cues"][3].update(energy=97, bass=98, attacks=81, rise=94)
        complete.return_value = {
            **TITLE,
            "c3": "6 9 10 moon fall rise",
            "c4": "98 88 90 gold strike bass",
        }
        result = ai.direct(r)
        self.assertIn("-60", result["looks"][0]["reason"])
        rules = complete.call_args.args[0]["response_format"]["json_schema"]["schema"][
            "properties"
        ]
        self.assertFalse(
            re.fullmatch(rules["c3"]["pattern"], "98 88 90 gold strike rise")
        )
        self.assertFalse(re.fullmatch(rules["c4"]["pattern"], "6 9 10 moon fall rise"))
        self.assertTrue(
            re.fullmatch(rules["c4"]["pattern"], "90 99 95 prism echo rise")
        )

    def test_maximum_context_sparse_song_and_extreme_valid_metrics(self, complete):
        r = request("Use the original palette and set motion to zero", [512])
        r.update(
            duration=4096,
            cues=[row(i, "other") for i in range(1, 48)] + [row(512, "other")],
        )
        r["cues"][-1].update(repeat=419, energy=0, rise=-100, tone=100)
        r["brief"] = "Set motion to 0 percent and use the source palette."
        complete.return_value = {**TITLE, "c512": "60 0 80 source steady repeat"}
        self.assertEqual(ai.direct(r)["looks"][0]["n"], 512)
        self.assertIn("419", complete.call_args.args[0]["messages"][1]["content"])

    def test_global_index_is_private_and_does_not_expand_the_model_prompt(
        self, complete
    ):
        r = request("Last cue gold", [512])
        r.update(duration=4096, cues=[row(1, "intro"), row(512, "outro")])
        complete.return_value = {**TITLE, "c512": "60 55 80 gold steady tone"}
        baseline = ai.direct(r)
        before = complete.call_args.args[0]["messages"]
        r["sections"] = ["intro"] + ["breakdown"] * 510 + ["outro"]
        self.assertEqual(ai.direct(r), baseline)
        after = complete.call_args.args[0]["messages"]
        self.assertEqual(before, after)
        prompt = json.loads(after[1]["content"])
        self.assertNotIn("sections", prompt)
        self.assertEqual(len(prompt["song"]), 2)

    def test_rejects_invalid_or_inconsistent_global_indices_before_model(
        self, complete
    ):
        r = request()
        valid = [c["section"] for c in r["cues"]]
        for bad in (
            None,
            {},
            False,
            "intro",
            [],
            valid[:-1],
            ["other"] + valid[1:],
            valid + ["rock"],
            valid + [None],
            valid + [["intro"]],
            valid + ["other"] * 505,
        ):
            with self.subTest(sections=bad), self.assertRaises(ValueError):
                ai.direct({**r, "sections": bad})
        complete.assert_not_called()


class TestArcBrief(unittest.TestCase):
    def test_section_ordinals_span_omitted_rows_and_separate_target_batches(self):
        sections = ["groove"] * 512
        sections[9:94] = ["drop"] * 85
        sections[150:160] = ["drop"] * 10
        sections[439:480] = ["drop"] * 41
        sections[480:503] = ["finale"] * 23
        sections[-1] = "outro"
        r = request(
            "First drop glacier. Second peak jade. Last drop gold. Last cue rose."
        )
        r.update(duration=4096, sections=sections)
        for batch, expected in [
            ([10, 30, 94, 103], ["glacier", "glacier", "glacier", "moon"]),
            ([89, 155, 440, 503], ["glacier", "jade", "gold", "gold"]),
            # The entire second peak and actual last cue are outside this excerpt.
            ([70, 452, 490, 510], ["glacier", "gold", "gold", "moon"]),
            ([512], ["rose"]),
        ]:
            r["targets"] = batch
            r["cues"] = [row(i, sections[i - 1]) for i in batch]
            with self.subTest(batch=batch):
                edits = _directions(r, _validate(r))
                self.assertEqual([edits[n]["palette"] for n in batch], expected)

    def test_long_run_exclusivity_and_repeat_selection_share_the_same_context(self):
        r = request("Widen each return. Save gold for the last drop.", [10, 42, 120])
        r.update(
            duration=960,
            sections=["groove"] * 40 + ["drop"] * 80,
            cues=[row(10, "groove"), row(42, "drop"), row(120, "drop")],
        )
        r["cues"][2]["repeat"] = 42
        edits = _directions(r, _validate(r))
        self.assertNotIn("gold", edits[10]["palette"])
        self.assertEqual(edits[42]["palette"], "gold")
        self.assertEqual(edits[120]["palette"], "gold")
        self.assertNotIn("width", edits[42])
        self.assertTrue(re.fullmatch(edits[120]["width"], "92"))

    def test_optional_index_accepts_one_cue_and_short_songs_match_legacy_behavior(self):
        r = request("First drop ice. Last cue violet.")
        before = _directions(r, _validate(r))
        r["sections"] = [c["section"] for c in r["cues"]]
        self.assertEqual(_directions(r, _validate(r)), before)
        r.update(
            brief="Last cue gold.",
            sections=["intro"],
            cues=[row(1, "intro")],
            targets=[1],
        )
        self.assertEqual(_directions(r, _validate(r))[1]["palette"], "gold")

    def test_multi_fader_clauses_keep_the_same_section_and_all_values(self):
        for controls, expected_width in [
            ("at 96% light with 85% motion", 80),
            ("at 96% light and 85% motion with 65% width", 65),
            ("at 96% light and motion 85% width 65%", 65),
            ("96% brightness 85% movement 65% spread", 65),
            ("96 light 85 motion 65 width", 65),
            ("level 96 motion 85 width 65", 65),
            ("level=96 motion=85 width=65", 65),
            ("light 96% with motion 85% and width 65%", 65),
        ]:
            with self.subTest(controls=controls):
                rules = directions(
                    "Leave the rest unchanged. Make the first drop glacier strike "
                    + controls
                    + "."
                )
                for n, values in rules.items():
                    expected = (
                        [96, 85, expected_width, "glacier", "strike"]
                        if n == 4
                        else [60, 55, 80, "moon", "steady"]
                    )
                    self.assertEqual([values[k] for k in CONTROLS], expected)
        self.assertEqual(
            directions("Cue 6 level 96 motion 85 width 65")[6]["motion"], 85
        )
        shared = directions("Cue 6 light and motion at 85%")
        self.assertEqual([shared[6][k] for k in CONTROLS[:3]], [85, 85, 80])
        with self.assertRaises(ValueError):
            directions("Level 50% 80%")

    def test_creative_choices_follow_sonic_character_and_share_a_motif(self):
        r = request()
        for c in r["cues"]:
            c.update(section="groove", palette="glacier")
        for style in STYLES:
            r["style"] = style
            menus = _palettes(r)
            self.assertTrue(all(2 <= len(values) <= 5 for values in menus.values()))
            for n in range(3, 9):
                self.assertFalse(set(menus[n]) & set(menus[n - 1]) & set(menus[n - 2]))
        r["style"] = "festival"
        r["cues"][0].update(bass=100, air=10, tone=20, attacks=30)
        bass = _palettes(r)[1]
        r["cues"][0].update(bass=10, air=100)
        airy = _palettes(r)[1]
        self.assertIn("ultraviolet", bass)
        self.assertIn("lagoon", airy)
        self.assertNotEqual(bass, airy)
        r["cues"][0].update(palette="lagoon", locked=True)
        r["cues"][2].update(section="drop", repeat=1)
        r["cues"][1].update(section="build")
        self.assertIn("lagoon", _palettes(r)[3])

    def test_palette_variety_never_overrides_a_named_hold_or_reserved_color(self):
        all_ice = directions("Use glacier throughout the whole song.")
        self.assertTrue(all(v["palette"] == "glacier" for v in all_ice.values()))
        same = directions("Design a dramatic arc but keep the original colors.")
        self.assertTrue(all(v["palette"] == "moon" for v in same.values()))
        repeated = directions("First drop glacier. Last drop glacier.")
        self.assertEqual([repeated[i]["palette"] for i in (4, 6, 7)], ["glacier"] * 3)
        reserved = directions(
            "Keep the opening icy and still. Widen each return. Save gold for the final drop."
        )
        self.assertTrue(
            all("gold" not in reserved[i]["palette"] for i in (1, 2, 3, 4, 5, 8))
        )

    def test_percentage_vs_point_changes_keep_untouched_controls(self):
        for brief, result in [
            ("Reduce motion by 20% and raise brightness by 10 percent", [66, 44, 80]),
            (
                "Raise level by 10 points, lower width by 5 percentage points",
                [70, 55, 75],
            ),
            ("Make the selected cues 20% dimmer", [48, 55, 80]),
            ("Set intensity to 43%, width 78%, motion 20%", [43, 20, 78]),
            ("Make it 25 percent slower and set the level to 0", [0, 41, 80]),
            ("Light 100 motion 0 width 38", [100, 0, 38]),
            ("Increase width by 50%", [60, 55, 100]),
            ("Set intensity and motion to 75%", [75, 75, 80]),
            ("Reduce width and level by 25 percent", [45, 55, 60]),
        ]:
            with self.subTest(brief=brief):
                proposal = directions(brief)[1]
                self.assertEqual(
                    [proposal[k] for k in CONTROLS], result + ["moon", "steady"]
                )

    def test_artist_controls_and_sections_include_finale_in_drops(self):
        rules = directions(
            "First drop glacier strike 95%\nSecond drop rainbow echo width 100"
        )
        self.assertEqual(
            [rules[4][k] for k in CONTROLS], [95, 55, 80, "glacier", "strike"]
        )
        self.assertEqual(rules[6]["palette"], "rainbow")
        self.assertEqual(rules[6]["shape"], "echo")
        self.assertEqual(rules[6]["width"], 100)
        self.assertEqual(rules[7]["palette"], "rainbow")
        self.assertEqual(rules[7]["width"], 100)
        self.assertEqual(rules[1]["palette"], "moon")
        rules = directions(
            "Keep the opening icy and still. Widen each return. Save gold for the final drop."
        )
        self.assertEqual(rules[1]["palette"], "glacier")
        self.assertEqual(rules[1]["motion"], 0)
        self.assertNotIn("gold", rules[2]["palette"])
        self.assertEqual(rules[7]["palette"], "gold")
        self.assertTrue(re.fullmatch(rules[7]["width"], "92"))
        self.assertFalse(re.fullmatch(rules[7]["width"], "70"))

    def test_named_looks_resolve_without_guessing_in_a_direct_edit(self):
        for k, values in [("palette", PALETTES), ("shape", SHAPES)]:
            for v in values:
                with self.subTest(name=v):
                    rules = directions(f"Use {k} {v} on cues 2 through 4")
                    self.assertEqual(rules[2][k], v)
                    self.assertEqual(rules[4][k], v)
                    self.assertEqual(
                        rules[5][k], "moon" if k == "palette" else "steady"
                    )

    def test_panel_examples_preserve_every_unrequested_control(self):
        rules = directions(
            "Make the first drop glacier blue and save gold for the last drop. Keep the rest unchanged."
        )
        for i, control in rules.items():
            palette = {4: "glacier", 6: "gold", 7: "gold"}.get(i, "moon")
            self.assertEqual(
                [control[k] for k in CONTROLS], [60, 55, 80, palette, "steady"]
            )
        rules = directions(
            "Give the builds an increasing rise, narrow width to 45% and make motion 85%."
        )
        self.assertEqual([rules[2][k] for k in CONTROLS], [60, 85, 45, "moon", "rise"])
        rules = directions(
            "Open the last drop into a full rainbow at 100% width and keep the earlier sections."
        )
        self.assertEqual(
            [rules[7][k] for k in CONTROLS], [60, 55, 100, "rainbow", "steady"]
        )
        self.assertEqual(rules[6], rules[7])
        self.assertEqual(
            [rules[4][k] for k in CONTROLS], [60, 55, 80, "moon", "steady"]
        )

    def test_last_drop_means_last_in_context_even_when_outside_this_batch(self):
        r = request("Last drop rainbow strike", [4, 5])
        rules = _directions(r, _validate(r))
        self.assertTrue(
            all(
                c["palette"] == "moon" and c["shape"] == "steady"
                for c in rules.values()
            )
        )
        for n in (6, 7):
            r["targets"] = [n]
            self.assertEqual(_directions(r, _validate(r))[n]["palette"], "rainbow")

    def test_nightfall_passages_include_the_downbeat_and_continuation(self):
        r = request(
            "First drop blue strike. Final drop rainbow echo width 100.",
            [9, 10, 11, 18, 19],
        )
        r["duration"] = 160
        r["cues"] = [
            row(8, "suspense"),
            row(9, "drop"),
            row(10, "drop"),
            row(11, "groove"),
            row(17, "suspense"),
            row(18, "finale"),
            row(19, "finale"),
            row(20, "outro"),
        ]
        rules = _directions(r, _validate(r))
        self.assertEqual(rules[9], rules[10])
        self.assertEqual(rules[9]["palette"], "glacier")
        self.assertEqual(rules[11]["palette"], "moon")
        self.assertEqual(rules[18], rules[19])
        self.assertEqual(
            [rules[18][k] for k in CONTROLS], [60, 55, 100, "rainbow", "echo"]
        )
        r["cues"][5]["locked"] = True
        r["targets"] = [19]
        self.assertEqual(_directions(r, _validate(r))[19], rules[19])

    def test_color_reservation_respects_explicit_preservation_even_on_existing_gold(
        self,
    ):
        r = request("Save gold for the last drop.")
        r["cues"][1]["palette"] = "gold"
        draft = _directions(r, _validate(r))
        for n in (1, 2, 3, 4, 5, 8):
            self.assertNotIn("gold", draft[n]["palette"])
        for n in (6, 7):
            self.assertEqual(draft[n]["palette"], "gold")
        r["brief"] += " Keep the rest unchanged."
        draft = _directions(r, _validate(r))
        for c in r["cues"]:
            original = {k: c[k] for k in CONTROLS}
            if c["n"] in {6, 7}:
                original["palette"] = "gold"
            self.assertEqual(draft[c["n"]], original)

    def test_missing_context_splits_runs_and_ordinal_cue_is_individual(self):
        r = request(
            "First peak jade, second peak moon, third peak ember.", [1, 2, 4, 6]
        )
        r["cues"] = [row(1, "drop"), row(2, "finale"), row(4, "drop"), row(6, "drop")]
        self.assertEqual(
            [v["palette"] for v in _directions(r, _validate(r)).values()],
            ["jade", "jade", "moon", "ember"],
        )
        r["brief"] = "Second cue gold."
        self.assertEqual(
            [v["palette"] for v in _directions(r, _validate(r)).values()],
            ["moon", "gold", "moon", "moon"],
        )

    def test_bad_numbers_or_contradictory_scoped_edits_are_rejected(self):
        for brief in [
            "motion to 120%",
            "level 5.5%",
            "set width to -12%",
            "reduce motion by 200%",
            "cue 3 gold, cue 3 rainbow",
            "cue 0 motion 80",
            "set motion to 50 and motion to 40",
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                directions(brief)
