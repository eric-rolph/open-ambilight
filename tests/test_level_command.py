"""Cue-only level requests, bounded provider choices and retained rehearsal drafts."""
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


CONTEXT = ("Timing edits: conform 2-4 shift -80ms\n"
           "All numbers start at 1. Current cue 12 layer 1, selected fixture 6.\n"
           "Show 128 BPM, 182.72 s, master 80%, 32 cues, 400 fixtures, venue 34x14x20 m.\n"
           "Eligible at current cue 12: 1-400.")


def request(brief, previous=""):
    draft = "\nPrevious draft:\n" + previous if previous else ""
    return {"task": "plan", "brief": brief, "context": CONTEXT + draft}


class LevelCommandTests(unittest.TestCase):
    def test_ranges_round_trip_through_provider_and_local_routes(self):
        for brief, command in [
            ("cue 12 levels 1-5=65 6=25.1234%", "cue 12 levels 1-5=65 6=25.1234%"),
            ("Cue 12 only, set fixtures 1–5 to 65%", "cue 12 levels 1-5=65"),
            ("Current cue only, set fixtures 1-400 to 0.0001%", "cue current levels 1-400=0.0001"),
            ("Cue 12 only, set fixtures 7-10 between 40% and 65%", "cue 12 levels 7-10=54"),
        ]:
            for provider in [None, "test/provider"]:
                complete = Mock(return_value={"commands": [command]})
                self.assertEqual(ai.direct(request(brief), complete=complete, override=provider),
                                 complete.return_value)
                body = complete.call_args.args[0]
                spec = body["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual((spec["minItems"], spec["maxItems"]), (1, 1))
                self.assertTrue(re.fullmatch(spec["items"]["pattern"], command))
                self.assertIn("cue-only", body["messages"][0]["content"])
                self.assertIn("1-400", body["messages"][-1]["content"])

    def test_provider_cannot_widen_scope_or_adjust_a_literal(self):
        brief = "Cue 12 only, set fixtures 7-10 between 40% and 65%"
        for wrong in ["cue 12 levels 7-10=39", "cue 12 levels 7-10=66", "cue 11 levels 7-10=60",
                      "cue 12 levels 7-11=55", "cue 12 levels 7-10=40 11=45", "cue 12 levels 7-10=40.5"]:
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request(brief), complete=Mock(return_value={"commands": [wrong]}))
        for wrong in ["cue 12 levels 4=25.1235", "cue 12 levels 4=25x1234", "cue 12 levels 4=25.1234%"]:
            with self.assertRaises(ai.ModelError):
                ai.direct(request("cue 12 levels 4=25.1234"), complete=Mock(return_value={"commands": [wrong]}))

    def test_malformed_or_out_of_range_assignments_never_reach_the_model(self):
        complete = Mock()
        for brief in ["cue 12 levels 1-10=55 10=40", "cue 33 levels 1=10", "cue 12 levels 401=10",
                      "cue 12 levels 1=10.55555", "cue 12 levels 2-1=10", "cue 12 levels 1=100.0001",
                      "cue 12 levels 0=5", "cue 12 levels 1=5e1", "cue 12 levels 1=1\n" * 25,
                      "cue 12 levels 1=20; master 80", "Cue 12 only, set fixtures 1-3 between 65% and 40%",
                      "Cue 12 only, set fixtures 1-3 between 65% and 101%",
                      "cue 12 levels " + " ".join(f"{n}=10" for n in range(1, 60))]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief), complete=complete)
        complete.assert_not_called()

    def test_400_levels_stay_in_order_when_revising_selected_fixture(self):
        prior = ["cue 12 levels " + " ".join(f"{n}={n % 101}" for n in range(lo, lo + 25))
                 for lo in range(1, 401, 25)]
        data = request("Cue 12 only, set selected fixture to 35%", "\n".join(prior))
        command = "cue 12 fixture selected level 35% only"
        complete = Mock(return_value={"commands": prior + [command]})
        self.assertEqual(ai.direct(data, complete=complete), complete.return_value)
        self.assertGreater(complete.call_args.args[0]["max_tokens"], 1300)
        for wrong in [prior[1:] + [command], prior[::-1] + [command], prior + [command.replace("35%", "36%")]]:
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=Mock(return_value={"commands": wrong}))
