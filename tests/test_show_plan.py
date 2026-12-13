"""In-memory local Director tests. No running model, network or fixtures."""
import json
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


SUMMARY = ("All numbers start at 1. Current cue 2 layer 1, selected fixture 3.\n"
           "Show 120 BPM, 180 s, master 80%, 4 cues, 14 fixtures, venue 34x14x20 m.\n"
           "Fixture groups truss (12): 1-12 / wings (2): 13-14\n"
           "Current Sunrise at 15 s\nCue 1 Lights (intro) 0s 2 layers\nCue 2 Sunrise (build) 15s 2 layers")


def request(brief, context=SUMMARY):
    return {"task": "plan", "brief": brief, "context": context}


class ShowPlanTests(unittest.TestCase):
    @patch.object(ai, "HTTPConnection")
    def test_loopback_structured_plan_and_followup(self, connect):
        lines = ["bpm 155", "master 60%", "cue 3 fade 2"]
        packet = {"choices": [{"message": {"content": json.dumps({"commands": lines})}}]}
        conn = connect.return_value
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: json.dumps(packet).encode())
        draft = "\nPrevious draft:\nbpm 155\nmaster 40%"
        response = ai.direct(request("Keep the previous BPM but set master to 60% and cue 3 fade to 2", SUMMARY + draft))
        self.assertEqual(response, {"commands": lines})
        connect.assert_called_once_with("127.0.0.1", 1234, timeout=60)
        method, path, body, _ = conn.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        sent = json.loads(body)
        self.assertEqual(sent["model"], ai.MODEL)
        self.assertNotIn("tools", sent)
        self.assertNotIn("Sunrise", sent["messages"][0]["content"])
        self.assertIn(draft, sent["messages"][-1]["content"])
        schema = sent["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["properties"]["commands"]["maxItems"], 24)
        self.assertEqual(schema["properties"]["commands"]["minItems"], 1)

    @patch.object(ai, "_complete")
    def test_reject_request_before_inference(self, complete):
        for bad in [{"model": "other"}, {"deep": True}, {"audio": "data"}, {"context": 1},
                    {"context": ""}, {"context": "a" * 6001}, {"brief": "b" * 1601},
                    {"brief": "  "}, {"brief": None}, {"brief": "\x00"}, {"brief": "\ud800"},
                    {"brief": "Turn on live output"}, {"brief": "Enable hardware now"}]:
            with self.subTest(case=bad), self.assertRaises(ValueError):
                ai.direct({**request("Retitle cue 3"), **bad})
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_ordered_actions_supported_by_model_grammar(self, complete):
        for brief, lines in [
            ("Start a new amphitheatre show then rescore rainbow", ["start amphitheatre", "rescore candy"]),
            ("Start waves x4-bar-20-89+jdc1-easy-11", ["start waves x4-bar-20-89+jdc1-easy-11"]),
            ("Start sandstone rivale-42", ["start sandstone rivale-42"]),
            ("Retime to 240 seconds", ["retime 240"]),
            ("Show name Sky, bpm 126, duration 90, master 80%, dim wings to 50%",
             ["show name Sky", "bpm 126", "duration 90", "master 80%", "group wings 50%"]),
            ("Venue 34 14 20 rock, add a 120-pixel strip to center", ["venue 34 14 20 rock", "add 1 strip center 120"]),
            ("Add 8 Rivale 42s to wings and spread them from 10 to 90", ["add 8 rivale-42 wings", "fixtures 15-22 spread 10 90"]),
            ("Fixtures 1,3-5 group wings, position 35 25 75, tilt -30, swap rivale-42",
             ["fixtures 1,3-5 group wings", "fixtures wings position 35 25 75", "fixtures wings tilt -30",
              "fixtures wings swap rivale-42"]),
            ("Rename cue 2 Midnight and move to 24.5 with a fade", ["cue 2 rename Midnight", "cue 2 move 0:24.500", "cue 2 fade 2"]),
            ("Shift cue 2 -0.25, duplicate at 25 seconds", ["cue 2 shift -0.25", "cue 2 duplicate 0:25"]),
            ("Insert a cue called Lights up at 30", ["insert cue at 0:30 Lights up"]),
            ("Insert cues every 4 bars, hold cue 3 for 8 beats", ["insert cues every 4 bars", "cue 3 hold 8 beats"]),
            ("Change cue 2 layer 1 level to 70%", ["cue 2 layer 1 level 70%"]),
            ("Rescore as ice dream pop", ["rescore ice"]),
            ("Cue 3 focus fixtures 2-4 pan -20 tilt 15", ["cue 3 focus fixtures 2-4 pan -20 tilt 15"]),
            ("Add a layer called Kick to cue 3 truss", ["cue 3 add layer truss Kick"]),
            ("On cue 3 duplicate layer 1 and mute layer 2", ["cue 3 layer 1 duplicate", "cue 3 layer 2 mute"]),
            ("Drop lead layer teal and amber, opening fan, half speed", ["cue drop layer lead teal and amber, opening fan, half speed"]),
            ('Cue "First drop" layer "Wash" target center', ['cue "First drop" layer "Wash" target center']),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": lines}
                self.assertEqual(ai.direct(request(brief)), {"commands": lines})

    @patch.object(ai, "_complete")
    def test_untrusted_results_never_execute_or_fall_back_to_a_score(self, complete):
        for bad in [None, [], {}, {"commands": []}, {"commands": "bpm 80"}, {"commands": [1]},
                    {"commands": ["bpm 128"], "run": True}, {"commands": ["bpm 128"] * 25},
                    {"commands": ["bpm 128\nmaster 90%"]}, {"commands": ["bpm 130", "start arena"]},
                    {"commands": ["cue 2 remove"]}, {"commands": ["activate outputs"]},
                    {"commands": ["cue 2 layer 1 teal, enable hardware"]}, {"commands": ["bpm 128; reboot"]}]:
            with self.subTest(response=bad), self.assertRaises(ai.ModelError):
                complete.return_value = bad
                ai.direct(request("Set BPM to 128 and make cue 2 teal"))

    @patch.object(ai, "_complete")
    def test_start_and_fixture_order_are_checked(self, complete):
        for brief, lines in [
            ("Start arena then rescore chrome", ["rescore chrome", "start arena"]),
            ("Start arena", ["start waves"]),
            ("Start a slow fade for cue 2", ["start blank"]),
            ("Start the show with blue lights", ["start blank"]),
            ("Add 8 heads and spread them", ["fixtures 15-22 spread 10 90", "add 8 moving_head truss"]),
            ("Add 8 moving heads and spread them", ["add 8 moving_head truss", "fixtures 1-8 spread 10 90"]),
            ("Add a 120 pixel strip", ["add 120 strip center"]),
            ("Change cue 2 layer 1 level to 70%", ["cue all layer 1 level 70%"]),
            ("Insert cues every 4 bars", ["add 4 moving_head wings"]),
            ("Rescore as ice dream pop", ["cue current layer current ice"]),
        ]:
            with self.subTest(brief=brief), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": lines}
                ai.direct(request(brief))

    @patch.object(ai, "_complete")
    def test_visual_effects_timeline_drafts(self, complete):
        for brief, commands in [
            ("Add a teal laser fan at the drop for 4 seconds at 65% intensity.",
             ["fx add laser drop 4", "fx last intensity 65%", "fx last pattern fan", "fx last color teal"]),
            ("Give me a winter FX score", ["fx score winter"]),
            ("FX add laser on the drop for eight seconds", ["fx add laser drop 8"]),
            ("Add pyro previews for the finale", ["fx add flame finale 0.75"]),
            ("Add bubbles at zero for 2.5 seconds", ["fx add bubbles 0 2.5"]),
            ("Put confetti at the current point and make its color #ff0245",
             ["fx add confetti current 3", "fx last color #ff0245"]),
            ("FX 3 set start and duration to 3 and 5", ["fx 3 start 3", "fx 3 duration 5"]),
            ("FX last fade in 1, fade out 2, speed 1.5, count 3 and seed 21",
             ["fx last fadein 1", "fx last fadeout 2", "fx last speed 1.5", "fx last count 3", "fx last seed 21"]),
            ("FX 4 x 35% y 10% depth 25% intensity 62% volume 45% spread 80%",
             ["fx 4 x 35%", "fx 4 y 10%", "fx 4 depth 25%", "fx 4 intensity 62%", "fx 4 volume 45%", "fx 4 spread 80%"]),
            ("Rename FX 3 Dawn and make the pattern a wave", ["fx 3 name Dawn", "fx 3 pattern wave"]),
            ("Mute FX 1, unmute FX 2, remove FX 3", ["fx 1 mute", "fx 2 unmute", "fx 3 remove"]),
            ("Start amphitheatre then FX score cinema", ["start amphitheatre", "fx score cinema"]),
            ("Add snow in the intro and confetti for the finale", ["fx add snow intro 8", "fx add confetti finale 2"]),
            ("Cue 2 layer 1 spark", ["cue 2 layer 1 spark"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": commands}
                self.assertEqual(ai.direct(request(brief)), {"commands": commands})
        for kind in ("laser", "flame", "spark", "fog", "haze", "jet", "confetti", "snow", "bubbles", "firework"):
            command = f"fx add {kind} 0 1"
            complete.return_value = {"commands": [command]}
            self.assertEqual(ai.direct(request(command))["commands"], [command])

    @patch.object(ai, "_complete")
    def test_preview_grammar_rejects_device_commands_and_invalid_durations(self, complete):
        for command in ("fx add confetti 0 0", "fx add confetti -1 2", "fx add confetti 0 0.00",
                        "fx add confetti drop 2\nfixtures all enable", "fx 1 trigger", "output on",
                        "fx last arm", "fx last remove", "fx add laser 0 2"):
            complete.return_value = {"commands": [command]}
            with self.subTest(command=command), self.assertRaises(ai.ModelError):
                ai.direct(request("Add confetti at the start"))

    @patch.object(ai, "_complete")
    def test_accepts_twenty_four_draft_actions_but_never_a_device_verb(self, complete):
        lines = [f"cue {i} fade 1" for i in range(1, 25)]
        complete.return_value = {"commands": lines}
        self.assertEqual(ai.direct(request("Give each cue a fade of 1"))["commands"], lines)
        schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
        pattern = schema["properties"]["commands"]["items"]["pattern"]
        self.assertIsNone(re.fullmatch(pattern, "fixtures all enable"))
        self.assertIsNone(re.fullmatch(pattern, "start blank"))
