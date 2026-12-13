"""Move-in-black requests through the shared Director route. No device I/O."""
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai

SHOW = ("All numbers start at 1. Current cue 4 layer 1, selected fixture 3.\n"
        "Show 120 BPM, 180 s, master 80%, 5 cues, 12 fixtures, venue 34x14x20 m.\n"
        "Fixture groups truss (10): 1-10 / wings (2): 11-12\n"
        "Current cue Mark · Fixtures 1–6 · Ready at 12 s · 2 s spare · Early from cue 2")
PANEL = "Mark v1\nDestination 4 fixtures 1-6\n" + SHOW


def request(brief, context=SHOW):
    return {"task": "plan", "brief": brief, "context": context}


@patch.object(ai, "_complete")
class TestMarkPlan(unittest.TestCase):
    def test_subject_and_destination_are_independent(self, complete):
        for phrase, output in [
            ("Prepare overhead lights for cue 4 while dark", "cue 4 mark truss auto"),
            ("Move fixtures 1-6 in black for cue 4 over 2 seconds", "cue 4 mark 1-6 early 0 2 0.25 all"),
            ("Move selected fixtures in black over two seconds", "cue current mark 3 early 0 2 0.25 all"),
            ("On cue 4, move fixtures 1-6 in black after 0.2 seconds over two seconds "
             "with 0.5 to settle using pan and tilt", "cue 4 mark 1-6 early 0.2 2 0.5 pan,tilt"),
            ("Cue 4 mark truss from 2 0.2 1.5 0.3 all", "cue 4 mark truss from 2 0.2 1.5 0.3 all"),
            ("cue 4 mark 1-6 early 0.2 1.5 0.3 pan,tilt,iris", "cue 4 mark 1-6 early 0.2 1.5 0.3 pan,tilt,iris"),
            ("cue 4 mark 1-6 time 0 2.5 0.25", "cue 4 mark 1-6 time 0 2.5 0.25"),
            ("cue 4 mark all auto", "cue 4 mark all auto"),
            ("cue 4 mark 1 clear", "cue 4 mark 1 clear"),
            ("On cues 4-5, make the truss marks slower", "cue 4-5 mark truss stretch 150"),
            ("Make the marks on fixtures 2,5 earlier", "cue current mark 2,5 earlier"),
            ("Clear marks for cue 4", "cue 4 mark all clear"),
        ]:
            with self.subTest(phrase=phrase):
                complete.return_value = {"commands": [output]}
                self.assertEqual(ai.direct(request(phrase)), complete.return_value)
                body = complete.call_args.args[0]
                schema = body["response_format"]["json_schema"]["schema"]
                rule = schema["properties"]["commands"]["items"]["pattern"]
                self.assertTrue(re.fullmatch(rule, output))
                self.assertFalse(re.fullmatch(rule, output + " extra"))
                self.assertIn("Early from cue 2", body["messages"][-1]["content"])

    def test_fixed_scope_and_prior_commands(self, complete):
        for phrase, action in [
            ("Prepare while dark", "auto"),
            ("Move over two seconds", "early 0 2 0.25 all"),
            ("Make the mark slower", "stretch 125"),
            ("Make it a little slower", "stretch 150"),
            ("Move in black over 2 seconds", "early 0 2 0.25 all"),
            ("Start earlier", "earlier"),
            ("Earlier", "earlier"),
            ("Start the mark earlier", "earlier"),
            ("Have them start earlier", "earlier"),
            ("Earlier please", "earlier"),
            ("End later", "mode late"),
            ("Finish as late as possible", "mode late"),
            ("from 3 0.1 1.5 0.25 iris,gobo", "from 3 0.1 1.5 0.25 iris,gobo"),
            ("Clear marks", "clear"),
        ]:
            with self.subTest(phrase=phrase):
                complete.return_value = {"commands": ["cue 4 mark 1-6 " + action]}
                self.assertEqual(ai.direct(request(phrase, PANEL + "\nPrevious draft:\n1-6 late")), complete.return_value)
        previous = "cue 4 mark truss late 0 2 0.25 all"
        complete.return_value = {"commands": [previous, "cue 4 mark truss earlier"]}
        self.assertEqual(ai.direct(request("Earlier", SHOW + "\nPrevious draft:\n" + previous)), complete.return_value)
        self.assertEqual(ai.direct(request(previous + "; Earlier")), complete.return_value)
        rolled = PANEL.replace("1-6", "1-32").replace("12 fixtures", "32 fixtures")
        complete.return_value = {"commands": ["cue 4 mark 1-32 earlier"]}
        self.assertEqual(ai.direct(request("Start the mark earlier", rolled + "\nPrevious draft:\n1-32 stretch 175")),
                         complete.return_value)

    def test_model_cannot_change_an_exact_edit_or_add_an_operation(self, complete):
        exact = "cue 4 mark 1-6 from 2 0.2 1.5 0.3 pan,tilt"
        for commands in [
            [exact.replace("cue 4", "cue 3")], [exact.replace("1-6", "all")],
            [exact.replace("from 2", "from 1")], [exact.replace("0.3", "0.4")],
            [exact.replace("pan,tilt", "all")], [exact + "\nmaster 80"], [exact, "master 20"],
            ["cue 4 mark 1-6 clear"],
        ]:
            complete.return_value = {"commands": commands}
            with self.assertRaises(ai.ModelError):
                ai.direct(request(exact))

    def test_invalid_requests_fail_before_inference(self, complete):
        for brief, context in [
            ("cue 4 mark rim auto", SHOW),
            ("cue 4 mark 1-13 auto", SHOW),
            ("cue 6 mark 1-6 early", SHOW),
            ("cue 4 mark 6-1 clear", SHOW),
            ("cue 4 mark truss early 0 121 0", SHOW),
            ("cue 4 mark truss from 6 0 1.5 0", SHOW),
            ("cue 4 mark 1 early 0 1.5 0 pan,pan", SHOW),
            ("cue 4 mark 1 early 0 1.5 0 dimmer", SHOW),
            ("cue 4 mark truss clear; master 0", SHOW),
            ("Prepare the chandelier while dark", SHOW),
            ("Move fixtures 1-6 in black for cue 4 over 2 seconds then reset", SHOW),
            ("Earlier", SHOW + "\nPrevious draft:\ncue 4 mark 1-6 auto\ncue 4 remove"),
            ("Earlier; later", PANEL),
            ("cue 4 mark all clear", PANEL),
            ("cue 3 mark 1-6 clear", PANEL),
            ("Prepare overhead heads in black", PANEL),
            ("Move in black and activate hardware", PANEL),
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, context))
        complete.assert_not_called()
