"""Fixture tracking proposals under each model route. No network or device access."""
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


SHOW = ("All numbers start at 1. Current cue 4 layer 1, selected fixture 3.\n"
        "Show 120 BPM, 180 s, master 80%, 5 cues, 12 fixtures, venue 34x14x20 m.\n"
        "Fixture 3 level from cue 2 · 20% · Move · Operator · Protected")


def request(brief, context=SHOW):
    return {"task": "plan", "brief": brief, "context": context}


class TrackingPlanTests(unittest.TestCase):
    def test_optical_percentages_are_bound_on_cues_and_playbacks(self):
        first = "cue 1 fixture 3 gobo iris only"
        expected = [first, "cue 2 fixture selected iris 78.125% only",
                    "executor 4 step 2 fixture 2 frost 50% track",
                    "cue 3 fixtures 6-2 frost 0% to 100% only",
                    "executor 1 step 3 fixtures 1-3 iris 80% to 25.5% track",
                    "cue 4 fixture 2 iris release",
                    "executor 1 step 3 assert fixture 3 frost"]
        data = request("; ".join(["Cue 2 only, set the selected fixture iris to 78.125 percent",
                                  "Track fixture 2 frost at 50% from playback 4 step 2",
                                  *expected[3:]]), SHOW + "\nPrevious draft:\n" + first)
        complete = Mock(return_value={"commands": expected})
        self.assertEqual(ai.direct(data, complete=complete), complete.return_value)
        for i, old, new in [(1, "iris", "level"), (1, "78.125", "78.126"),
                            (2, "frost", "iris"), (3, "100%", "99%"), (4, "25.5%", "0%")]:
            wrong = expected.copy()
            wrong[i] = wrong[i].replace(old, new)
            with self.subTest(replacement=wrong[i]), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value={"commands": wrong}))

    def test_invalid_beam_percentages_never_reach_provider(self):
        complete = Mock()
        for line in ["cue 1 fixture 3 iris 85 only", "cue 2 fixture 4 frost 100.001% track",
                     "cue 2 fixture 4 iris -0% only", "cue 1 fixture 2 frost 62.1234% track",
                     "cue 3 fixtures 2-5 iris 20% to 110% only",
                     "executor 1 step 1 fixture 3 frost -30% track",
                     "cue 1 fixture 3 cells 1-3 iris 50% only",
                     "cue 1 fixture 3 cell 1 frost release", "cue 1 fixture 3 gobo iris 60% only"]:
            with self.subTest(line=line), self.assertRaises(ValueError):
                ai.direct(request(line), complete=complete)
        complete.assert_not_called()

    def test_timing_and_range_grammars_stay_distinct(self):
        from tracking_plan import tracking_rules
        for line in ["cue 1 fixtures 1-3 pan from 10% to 80%", "cue 1 fixtures 1-2 delay pan until 20%"]:
            self.assertIsNone(tracking_rules(line, SHOW, re.escape, 24))
        for line in ["cue 1 fixture selected cells 1-4 level 20% to 80% only",
                     "cue 1 fixtures 1-2 color blue only"]:
            draft = {"commands": [line.replace("blue", "#132aff")]}
            self.assertEqual(ai.direct(request(line), complete=Mock(return_value=draft)), draft)

    def test_ranges_are_bound_before_generation_and_cannot_be_widened(self):
        for line in ["cue 2 fixtures 3-1 pan -12.5 to 12.5 only",
                     "executor 1 step 2 fixture 2 cells 3-8 level 80% to 20% track",
                     "cue 1 fixtures 2-3 indexedgobo 2@reverse33 track",
                     "cue 2 fixtures 2-3 cells 4-6 color release"]:
            complete = Mock(return_value={"commands": [line]})
            self.assertEqual(ai.direct(request(line), complete=complete)["commands"], [line])
            with self.assertRaises(ai.ModelError):
                ai.direct(request(line), complete=Mock(return_value={"commands": [line.replace("-", "-1", 1)]}))
        stub = Mock()
        for bad in ["cue 2 fixtures 3-13 pan -12 to 12 only", "cue 2 fixtures 1-3 pan -12 to 181 track",
                    "cue 3 fixtures 1-2 cells 1-5000 level 0% to 100% only",
                    "cue 2 fixtures 1-3 cells 1-4 zoom 15 only", "cue 2 fixtures 1-2 fixedgobo 1 to 2 track"]:
            with self.assertRaises(ValueError):
                ai.direct(request(bad), complete=stub)
        stub.assert_not_called()

    def test_ownership_drafts_never_expand_a_target_or_become_transport(self):
        lines = ["executor 2 priority high soft", "executor 2 step 3 assert fixture 4 cell 5 color"]
        ask = request("; ".join(lines).replace("executor", "Playback"))
        self.assertEqual(ai.direct(ask, complete=Mock(return_value={"commands": lines}))["commands"], lines)
        for replacement in ["executor 2 assert all", "executor 2 step 3 assert fixture 4", "executor 2 go"]:
            with self.assertRaises(ai.ModelError):
                ai.direct(ask, complete=Mock(return_value={"commands": [lines[0], replacement]}))
        for bad in ["executor 2 priority htp hard", "executor 2 step 3 assert fixture 13", "executor 65 assert all"]:
            with self.assertRaises(ValueError):
                ai.direct(request(bad), complete=Mock(return_value={"commands": [bad]}))

    def test_fixture_and_emitter_attributes_are_bound_across_cues_and_playbacks(self):
        for brief, line in [
            ("Cue 2 only, set fixture 1 pan to -15.25 degrees", "cue 2 fixture 1 pan -15.25 only"),
            ("Track fixture 2 tilt to 12° from cue 4", "cue 4 fixture 2 tilt 12 track"),
            ("Track fixture 3 zoom 42 from cue 3", "cue 3 fixture 3 zoom 42 track"),
            ("Track fixture 2 circular prism slot 1 reverse at 25% from cue 4", "cue 4 fixture 2 prism1 1@reverse25 track"),
            ("Cue 2 only, set fixture 1 prism 1 macro 16", "cue 2 fixture 1 prism1 macro16 only"),
            ("Track fixture 2 second gobo 5 index 35% from cue 4", "cue 4 fixture 2 secondgobo 5@index35 track"),
            ("Track fixture 2 gobo dots from cue 4", "cue 4 fixture 2 gobo dots track"),
            ("Track fixture 2 cell 3 color blue from cue 2", "cue 2 fixture 2 cell 3 color #003dff track"),
            ("Cue 2 only, set fixture 3 cell 2 to 0%", "cue 2 fixture 3 cell 2 level 0% only"),
            ("Release fixture 4 cell 3 level on cue 4", "cue 4 fixture 4 cell 3 level release"),
            ("executor 1 step 1 fixture 1 pan 38 track", "executor 1 step 1 fixture 1 pan 38 track"),
            ("Block fixture 3 cell 7 color at playback 4 step 8", "executor 4 step 8 fixture 3 cell 7 color block"),
        ]:
            with self.subTest(brief=brief):
                complete = Mock(return_value={"commands": [line]})
                self.assertEqual(ai.direct(request(brief), complete=complete), complete.return_value)
                spec = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertTrue(re.fullmatch(spec["items"]["pattern"], line))
        for line, replacement in [
            ("cue 2 fixture 3 pan -15.25 only", "cue 2 fixture 3 pan -15x25 only"),
            ("cue 2 fixture 3 gobo dots track", "cue 2 fixture 3 gobo bars track"),
            ("cue 3 fixture 3 cell 2 level 0% track", "cue 3 fixture 3 cell 1 level 0% track"),
            ("executor 1 step 2 fixture 1 tilt 13 track", "cue 2 fixture 1 tilt 13 track"),
            ("executor 1 step 2 fixture 1 tilt 13 track", "executor 2 step 2 fixture 1 tilt 13 track"),
        ]:
            with self.subTest(replacement=replacement), self.assertRaises(ai.ModelError):
                ai.direct(request(line), complete=Mock(return_value={"commands": [replacement]}))

    def test_invalid_equipment_requests_never_reach_provider(self):
        complete = Mock()
        for brief in [
            "cue 2 fixture 3 pan -181 track", "cue 2 fixture 3 tilt 91 only",
            "cue 2 fixture 4 zoom 70 track", "cue 1 fixture 3 zoom 20% only",
            "cue 2 fixture 2 prism2 macro1 track", "cue 2 fixture 2 prism1 2@reverse20 track",
            "cue 2 fixture 2 prism1 macro17 track", "cue 2 fixture 2 prism2 1@reverse101 track",
            "cue 1 fixture 3 cell 0 level 20% only", "cue 2 fixture 1 cell 3 gobo dots only",
            "cue 1 fixture 4 cell 250001 level block", "cue 2 fixture 3 gobo 1 only",
            "cue 1 fixture 2 color dots only", "cue 1 fixture 3 level 8 track",
            "executor 65 step 1 fixture 1 gobo dots track", "executor 3 step 33 fixture 2 tilt 0 track",
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief), complete=complete)
        complete.assert_not_called()

    def test_exact_and_spoken_requests_generate_a_bounded_schema(self):
        for brief, line in [
            ("Track fixture 3 at 40% from cue 1", "cue 1 fixture 3 level 40% track"),
            ("Cue 2 only, set fixture 3 to 70%", "cue 2 fixture 3 level 70% only"),
            ("Track a deep blue color on fixture 4 from cue 3", "cue 3 fixture 4 color #1428AD track"),
            ("Release fixture 3 level at cue 4", "cue 4 fixture 3 level release"),
            ("Please block fixture 4 colour on cue 2.", "cue 2 fixture 4 color block"),
            ("Clear fixture 1 color on cue 4", "cue 4 fixture 1 color clear"),
            ("Track the selected fixture at 52.125 percent from the current cue",
             "cue current fixture selected level 52.125% track"),
            ("On cue 2 only, set fixture 3 to amber", "cue 2 fixture 3 color #F4B300 only"),
            ("cue current fixture selected color #fFa300 only", "cue current fixture selected color #fFa300 only"),
            ("cue 4 fixture 3 level 0% track", "cue 4 fixture 3 level 0% track"),
            ("cue 5 fixture 3 color release", "cue 5 fixture 3 color release"),
        ]:
            with self.subTest(brief=brief):
                complete = Mock(return_value={"commands": [line]})
                self.assertEqual(ai.direct(request(brief), complete=complete), complete.return_value)
                body = complete.call_args.args[0]
                self.assertIn("Operator · Protected", body["messages"][-1]["content"])
                spec = body["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual((spec["minItems"], spec["maxItems"]), (1, 1))
                self.assertTrue(re.fullmatch(spec["items"]["pattern"], line))
                self.assertFalse(re.fullmatch(spec["items"]["pattern"], line + " extra"))
                if "#1428AD" in line:
                    self.assertFalse(re.fullmatch(spec["items"]["pattern"], line.replace("#1428AD", "#000000")))

    def test_provider_preserves_prior_commands_and_order(self):
        first = "cue 1 fixture 1 color #abc123 track"
        second = "cue 2 fixture 3 level 66.5% only"
        third = "cue 4 fixture 4 level release"
        data = request("Cue 2 only, set fixture 3 to 66.5%; Release fixture 4 level at cue 4",
                       SHOW + "\nPrevious draft:\n" + first)
        complete = Mock(return_value={"commands": [first, second, third]})
        self.assertEqual(ai.direct(data, complete=complete, override="provider/test"), complete.return_value)
        self.assertEqual(complete.call_args.args[0]["model"], "provider/test")
        for wrong in [[second, third], [first, third, second], [first, second, second],
                      [first.replace("#abc123", "#123abc"), second, third]]:
            complete.return_value = {"commands": wrong}
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=complete)

    def test_provider_cannot_change_target_mode_attribute_or_level(self):
        data = request("Track fixture 3 at 40.5% from cue 1")
        line = "cue 1 fixture 3 level 40.5% track"
        for wrong in [line.replace("cue 1", "cue 2"), line.replace("fixture 3", "fixture selected"),
                      line.replace("40.5", "40.6"), line.replace("40.5", "40x5"),
                      line.replace("track", "only"), "cue 1 fixture 3 level clear",
                      "cue 1 fixture 3 color #abc123 track", line + "\nmaster 30", "connect"]:
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value={"commands": [wrong]}), override="provider/test")
        for wrong in ["#000000", "#fff", "navy", "60%", "#12345678"]:
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request("Track deep blue on fixture 4 from cue 3"),
                          complete=Mock(return_value={"commands": [f"cue 3 fixture 4 color {wrong} track"]}))

    def test_rejects_ambiguous_or_unrequested_edits_before_inference(self):
        complete = Mock()
        for brief in [
            "Set fixture 3 to 70% on cue 2", "cue 2 fixture 3 level 70%", "track fixture 3 at 80%",
            "track fixtures 3-5 at 90% from cue 1", "cue 2 fixture 3 level 100.001% track",
            "cue 4 fixture 13 color #112233 only", "cue 6 fixture 3 level clear",
            "cue 2 fixture 3 level #ffffff only", "cue 1 fixture 2 color 88% only",
            "cue 1 fixture 3 color #000000 track", "Track fixture 1 at -2% from cue 3",
            "Track fixture 3 at 50% from cue 1 only", "Track fixture 1 at 0% from cue 1; master 0",
            "Track fixture 1 at 70% from cue 1 and enable hardware", "cue 1 fixture 2 level block; connect",
            "Track red on fixture 1 from cue 2 then go", "cue 1 fixture 3 level clear\n" * 25,
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief), complete=complete)
        for context in [SHOW.replace(", selected fixture 3", ""), SHOW + "\nPrevious draft:\nmaster 50"]:
            with self.assertRaises(ValueError):
                ai.direct(request("cue 1 fixture selected level 60% track", context), complete=complete)
        complete.assert_not_called()
