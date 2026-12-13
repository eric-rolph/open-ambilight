"""Multipart instructions through both Director paths. No live transport or device."""
import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from timing_plan import PREFIX

PART = {"number": 1, "name": "Blue Hour", "count": 5, "patch": "1-4,8", "lanes": ["pan", "tilt"],
        "ease": "smooth", "delay": .5, "duration": 4}
SUMMARY = {"bpm": 120, "count": 1, "scene": "build", "fade": 0, "order": "left", "stagger": 30,
           "fixtures": 12, "selection": "1-4,8", "parts": [PART], "groups": ["truss", "wings"]}
SHOW = ("All numbers start at 1. Current cue 2 layer 1, selected fixture 3.\n"
        "Show 120 BPM, 180 s, master 80%, 4 cues, 12 fixtures, venue 34x14x20 m.\n"
        "Fixture groups truss (10): 1-10 / wings (2): 11-12\n"
        "Current cue parts 1 · base 0 s · complete 4.5 s\n"
        "Part 1 Blue Hour · fixtures 1-4,8 · pan,tilt · 0.5 s delay · 4 s fade · smooth")


def request(brief, context=None, **edits):
    return {"task": "plan", "brief": brief, "context": context or PREFIX + json.dumps({**SUMMARY, **edits})}


@patch.object(ai, "_complete")
class TestCuePartPlan(unittest.TestCase):
    def test_multipart_direct_and_show_assistant(self, complete):
        for phrase, key, output in [
            ("Part 1 pan on selected fixtures after 1 second over 4 seconds", "part_1", "part 1 1-4,8 pan 1s 4s smooth"),
            ("Part 2 color on truss after 2 beats over 0 seconds", "part_2", "part 2 truss color 2b 0s linear"),
            ("Part 2 color and up on all fixtures over four beats named Red Dawn", "part_2",
             "part 2 all color,up 0s 4b in name Red Dawn"),
            ("Part 2 pan and tilt on fixtures 1-4, 8 after one beat over two seconds out", "part_2",
             "part 2 1-4,8 position 1b 2s out"),
            ("part 1 1-4,8 pan,tilt 0.5s 8b smooth name Cross the Stage", "part_1",
             "part 1 1-4,8 pan,tilt 0.5s 8b smooth name Cross the Stage"),
            ("Retime part 1 after 1 second over 3 seconds", "part_1", "part 1 time 1s 3s"),
            ("Make part 1 slower", "part_1", "part 1 stretch 125"),
            ("Make part 1 twice as fast", "part_1", "part 1 stretch 50"),
            ("part 1 stretch 125% in", "part_1", "part 1 stretch 125 in"),
            ("Rename part 1 to Blue Hour", "part_1", "part 1 rename Blue Hour"),
            ("Clear part 2", "part_2", "part 2 clear"),
            ("Clear all parts", "part_all", "part all clear"),
            ("Score cue parts", "part_score", "part score"),
            ("Design cue parts", "part_score", "part score"),
        ]:
            with self.subTest(phrase=phrase):
                complete.return_value = {key: output}
                self.assertEqual(ai.direct(request(phrase)), {"commands": [output]})
                body = complete.call_args.args[0]
                rule = body["response_format"]["json_schema"]["schema"]["properties"][key]["pattern"]
                self.assertTrue(re.fullmatch(rule, output))
                self.assertFalse(re.fullmatch(rule, output + "\npart all clear"))
                self.assertIn("Blue Hour", body["messages"][-1]["content"])
                addressed = "cue 2-3 timing " + (output.replace("1-4,8", "3") if "selected" in phrase else output)
                complete.return_value = {"commands": [addressed]}
                self.assertEqual(ai.direct(request("On cues 2-3, " + phrase, SHOW)), {"commands": [addressed]})

    def test_scoring_then_retime_keeps_scopes_and_chosen_rhythms(self, complete):
        complete.return_value = {"part_1": "part 1 stretch 65 out", "part_score": "part score"}
        self.assertEqual(ai.direct(request("Score parts; Make part 1 snappier")),
                         {"commands": ["part score", "part 1 stretch 65 out"]})
        existing = "cue 4 timing part 1 1-4,8 pan,tilt 0.5s 8b smooth name Cross the Stage"
        edits = [existing, "cue 4 timing part 1 stretch 150"]
        complete.return_value = {"commands": edits}
        self.assertEqual(ai.direct(request("On cue 4, make part 1 slower", SHOW + "\nPrevious draft:\n" + existing)),
                         {"commands": edits})
        complete.return_value = {"commands": edits[::-1]}
        with self.assertRaises(ai.ModelError):
            ai.direct(request("On cue 4, make part 1 slower", SHOW + "\nPrevious draft:\n" + existing))

    def test_no_invented_cues_attributes_units_or_duration(self, complete):
        phrase = "part 2 1-4,8 iris,color 1b 2s out name Rise"
        for wrong in ("part 2 all iris,color 1b 2s out name Rise", phrase.replace("1b", "1s"),
                      phrase.replace(" 2 ", " 3 "), phrase.replace("iris,color", "beam"),
                      phrase.replace("Rise", "Bright"), "part all clear"):
            complete.return_value = {"part_2": wrong}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request(phrase))
        for wrong in ("cue 3 timing part 1 stretch 50", "cue 2 timing part 1 stretch 125",
                      "cue 2 timing part 1 stretch 50 in", "cue 2 timing part 2 stretch 50"):
            complete.return_value = {"commands": [wrong]}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request("On cue 2, make part 1 twice as fast", SHOW))

    def test_invalid_input_does_not_reach_model(self, complete):
        for phrase in ("part 0 time 1 2", "part 100 time 1 2", "part 2 13 iris 1 2",
                       "part 2 all iris,beam 1 2", "part 2 all color 241b 3s", "part 2 center pan 2s 1s",
                       "part 2 all color 1s 121s", "part 2 all color 1s 100%", "part 2 all color 0 2 bad",
                       "part 2 all color 1 3 name (.*)", "part 2 all color 0 1\npart 2 clear",
                       "part 1 stretch 0%", "part 1 stretch 1001", "Make part 3 invisible"):
            with self.subTest(phrase=phrase), self.assertRaises(ValueError):
                ai.direct(request(phrase))
        for edit in ({"parts": None}, {"parts": [PART, PART]}, {"groups": ["other"]}, {"groups": ["truss", "truss"]},
                     {"parts": [{**PART, "patch": "1-6"}]}, {"parts": [{**PART, "delay": False}]},
                     {"parts": [{**PART, "name": "name\npart all clear"}]}):
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                ai.direct(request("Make part 1 slower", **edit))
        complete.assert_not_called()
