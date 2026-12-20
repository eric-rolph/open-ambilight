"""In-memory local Director tests. No running model, network or fixtures."""
import json
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai

SUMMARY = ("All numbers start at 1. Current cue 2 layer 1, selected fixture 3.\n"
           "Show 120 BPM, 180 s, master 80%, 4 cues, 14 fixtures, venue 34x14x20 m.\n"
           "Fixture groups truss (12): 1-12 / wings (2): 13-14\n"
           "Current Sunrise at 15 s\nCue 1 Lights (intro) 0s 2 layers\nCue 2 Sunrise (build) 15s 2 layers")


def request(brief, context=SUMMARY):
    return {"task": "plan", "brief": brief, "context": context}


@patch.object(ai, "_complete")
class TestExistingMotion(unittest.TestCase):
    summary = (SUMMARY.replace("4 cues", "32 cues") +
               "\nMotion cue 2 layer 1 path 4 phrase 3 beats 8 keep none levels 30,75,30"
               "\nMotion cue 1 layer 2 path 5 phrase 0 beats 0 keep none"
               "\nMotion cue 7 layer 2 path 0 phrase 25 beats 16 keep none levels "
               "8,8,100,60,28,24,8,8,100,60,28,24,8,8,100,60,28,24,8,8,100,60,28,24,8")

    def test_bounds_and_address_in_the_actual_model_schema(self, complete):
        for brief, command in [
            ("cue 1 layer 2 path a little wider", "cue 1 layer 2 path widen 8%"),
            ("cue 7 layer 2 phrase key 3 level softer", "cue 7 layer 2 phrase key 3 level 80%"),
            ("cue 7 layer 2 phrase key 3 at 0.75", "cue 7 layer 2 phrase key 3 at 0.75"),
            ("Mirror the focus path", "cue current layer current path mirror"),
            ("On cue current layer 1, path mark 2 left 0.5 m", "cue current layer 1 path mark 2 left 0.5 m"),
            ("cue 2 layer current phrase loop", "cue 2 layer current phrase loop"),
            ("cue 2 layer 1 focus mark 2 curve smooth", "cue 2 layer 1 path mark 2 smooth"),
            ("cue 2 layer 1 motion key 2 phase 30%", "cue 2 layer 1 phrase key 2 phase 30%"),
            ("cue 2 layer 1 keyframe 2 hue 4", "cue 2 layer 1 phrase key 2 hue 4"),
            ("phrase key 1 level punchier", "cue current layer current phrase key 1 level 45%"),
            ("phrase key 2 ease soft", "cue current layer current phrase key 2 ease smooth"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [command]}
                self.assertEqual(ai.direct(request(brief, self.summary)), complete.return_value)
                payload = complete.call_args.args[0]
                system, user = payload["messages"]
                self.assertNotIn(self.summary, system["content"])
                self.assertIn(self.summary, user["content"])
                rules = payload["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual((rules["minItems"], rules["maxItems"]), (1, 1))
                pattern = rules["items"]["pattern"]
                self.assertTrue(re.fullmatch(pattern, command))
                for wrong in ("cue all layer all path mirror", "cue 7 layer 2 phrase key 3 level 100%",
                              "cue 7 layer 2 phrase key 3 at 0x75", "cue 1 layer 2 path widen 70%",
                              "cue 7 layer 2 level 80%", "fixtures all zoom 15"):
                    self.assertFalse(re.fullmatch(pattern, wrong))

    def test_exact_multi_step_and_preserved_draft(self, complete):
        for action in ("path reverse", "path fit cue", "path over 8 beats", "path mark 3 at 6.5 beats",
                       "path over 8.1 seconds", "path mark 2 smooth", "path mark 2 at 0.254786 seconds",
                       "path narrow 20%", "path widen 15%", "path mark 2 upstage 1 m", "phrase over 4 beats",
                       "phrase loop", "phrase once", "phrase key 2 level 75%", "phrase key 2 zoom 8",
                       "phrase key 2 hue -35", "phrase key 2 iris 40.5%", "phrase key 2 frost 5%",
                       "phrase key 2 travel 20%", "phrase key 2 phase 33%", "phrase key 2 spread 85%",
                       "phrase key 2 at 1.5", "phrase key 2 ease hold", "phrase key 2 ease linear"):
            command = "cue current layer current " + action
            complete.return_value = {"commands": [command]}
            with self.subTest(command=command):
                self.assertEqual(ai.direct(request(command, self.summary)), complete.return_value)
        prior = "cue 7 layer 2 phrase key 3 level 40%"
        extra = "cue 1 layer 2 path reverse\ncue 7 layer 2 phrase key 3 level softer"
        complete.return_value = {"commands": [prior, "cue 1 layer 2 path reverse", "cue 7 layer 2 phrase key 3 level 35%"]}
        context = self.summary + "\nPrevious draft:\n" + prior
        self.assertEqual(ai.direct(request(extra, context)), complete.return_value)
        complete.return_value["commands"][-1] = "cue 7 layer 2 phrase key 3 level 85%"
        with self.assertRaises(ai.ModelError):
            ai.direct(request(extra, context))

    def test_rejects_changed_motion_controls_and_reordered_targets(self, complete):
        one = "cue 1 layer 2 path mark 2 at 3.5 beats"
        two = "cue 7 layer 2 phrase key 3 level 75%"
        for commands in ([one], [one, two, two], [two, one], [one, one], [one, "master 100%"],
                         [one, two.replace("layer 2", "layer 3")], [one, two.replace("75", "70")],
                         [one, two.replace("key 3", "key 4")], [one, two.replace("phrase key 3 ", "")],
                         [one, two.replace("level", "spread")], [one.replace("mark 2", "mark 3"), two],
                         [one.replace("3.5", "3x5"), two], [one.replace("cue 1", "cue all"), two]):
            complete.return_value = {"commands": commands}
            with self.subTest(commands=commands), self.assertRaises(ai.ModelError):
                ai.direct(request(one + "\n" + two, self.summary))

    def test_invalid_motion_and_missing_inventory_never_reach_provider(self, complete):
        for brief in ("cue all layer 2 path mirror", "cue 1 layer 2 phrase loop", "cue 7 layer 2 path reverse",
                      "cue 7 layer 2 phrase key 26 zoom 8", "cue 4 layer 2 path reverse",
                      "cue 2 layer 1 phrase key 1 level softer\ncue 2 layer 1 phrase key 1 level softer",
                      "cue 7 layer current phrase loop", "path mark 4 at 1 seconds", "path mark 4 smooth",
                      "cue 2 layer 1 path mark 1 at 2 beats", "path mark 5 left 2 m", "path narrow 100%",
                      "path wider 80% then change the cue", "path mark 2 lower 1 beats", "path mark 2 at 5 m",
                      "path over 0.00032 seconds", "path over 3601 seconds", "phrase over 12 seconds",
                      "phrase key 2 level 101%", "phrase key 2 travel 0.5", "phrase key 2 zoom 65",
                      "phrase key 2 hue -181", "phrase key 2 at 8", "phrase key 3 ease hold", "phrase key 1 at 2",
                      "phrase key 3 at 7", "phrase over 0.1 beats", "phrase over 1025 beats", "phrase key 2 ease 20%",
                      "cue 7 layer 2 phrase key 3 level brighter", "cue 7 layer 2 phrase key 3 level 75%\nmaster 30%",
                      "cue 7 layer 2 phrase key 3 level 75% activar la red", "cue 1 layer 2 path mirror\n" * 25):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.summary))
        for context in (SUMMARY, self.summary.replace("75,30", "130,30"), self.summary.replace("75,30", "30"),
                        self.summary.replace("phrase 25", "phrase 33"), self.summary + "\nPrevious draft:\nmaster 50%",
                        self.summary + "\nMotion cue 2 layer 1 path 5 phrase 0 beats 0 keep none"):
            with self.subTest(context=context), self.assertRaises(ValueError):
                ai.direct(request("cue 2 layer 1 path reverse", context))
        complete.assert_not_called()

    def test_largest_phrase_and_unrelated_label(self, complete):
        context = self.summary + "\nMotion cue 31 layer 24 path 128 phrase 32 beats 16 keep none levels " + "50," * 31 + "50"
        command = "cue 31 layer 24 phrase key 32 level 60%"
        complete.return_value = {"commands": [command]}
        self.assertEqual(ai.direct(request(command, context)), complete.return_value)
        complete.return_value = {"commands": ["cue 7 rename Last phrase"]}
        self.assertEqual(ai.direct(request("cue 7 rename Last phrase", context)), complete.return_value)

    def test_kept_motion_and_locked_cues(self, complete):
        for control, edit in (("focusPath", "path mirror"), ("choreography", "phrase once")):
            for context in (self.summary.replace("keep none", "keep both"),
                            self.summary.replace("keep none", "keep " + edit.split()[0]),
                            self.summary + "\nPreserve on current cue and selected layer: layer." + control + ".",
                            self.summary + "\nCurrent arc source steady level 98 motion 70 width 90 locked"):
                with self.subTest(context=context), self.assertRaisesRegex(ValueError, "protected"):
                    ai.direct(request("cue 2 layer 1 " + edit, context))
        complete.assert_not_called()
        complete.return_value = {"commands": ["cue current layer current phrase loop"]}
        self.assertEqual(ai.direct(request("phrase loop", self.summary.replace("keep none", "keep path"))),
                         complete.return_value)


class ProductionRescoreTests(unittest.TestCase):
    prefix = "Production rescore v1\n"
    context = (prefix + "Allowed styles prism=Prism · euphoric EDM, nocturne=Nocturne · cinematic, "
               "inferno=Embers, chrome=Chrome, lagoon=Tidal, candy=Kaleidoscope, velvet=Velvet, ice=Halation\n"
               'Equipment {"moving_head":191,"moving_head (muted)":1,"matrix":128,"strip":80}\n'
               'Active fixture counts by mapped capability {"zoom":191,"pan":191,"tilt":239}\n'
               'Tempo 128 BPM, 32 cues, 2 locked.\n'
               'Music [seconds,scene,energy,bass] [[0,"intro",18,10],[30,"drop",98,96]]')
    brief = "Build from a restrained opening to a euphoric release"

    @patch.object(ai, "HTTPConnection")
    def test_wire_includes_summary_and_only_one_style(self, connect):
        conn = connect.return_value
        packet = {"choices": [{"message": {"content": '{"commands":["rescore prism"]}'}}]}
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: json.dumps(packet).encode())
        self.assertEqual(ai.direct(request(self.brief, self.context)), {"commands": ["rescore prism"]})
        sent = json.loads(conn.request.call_args.args[2])
        system, user = sent["messages"]
        self.assertEqual(system["role"], "system")
        self.assertEqual(user["role"], "user")
        self.assertIn(self.context, user["content"])
        self.assertIn(self.brief, user["content"])
        self.assertNotIn(self.context, system["content"])
        self.assertNotIn(self.brief, system["content"])
        self.assertTrue(user["content"].endswith(self.brief))
        response = sent["response_format"]["json_schema"]
        self.assertTrue(response["strict"])
        schema = response["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["commands"])
        self.assertEqual(set(schema["properties"]), {"commands"})
        commands = schema["properties"]["commands"]
        self.assertEqual((commands["minItems"], commands["maxItems"]), (1, 1))
        styles = "prism nocturne inferno chrome lagoon candy velvet ice".split()
        self.assertCountEqual(commands["items"]["enum"], ["rescore " + style for style in styles])
        self.assertIn(json.dumps(commands["items"]["enum"]), user["content"])
        self.assertIn('{"commands":["rescore STYLE"]}', user["content"])
        # The aesthetic guide and the constrained vocabulary must agree.
        for message in (system, user):
            guide = re.findall(r"^(rescore [a-z]+) = .+$", message["content"], re.MULTILINE)
            self.assertCountEqual(guide, commands["items"]["enum"])
        for style in styles:
            expected = {"commands": ["rescore " + style]}
            packet["choices"][0]["message"]["content"] = json.dumps(expected)
            self.assertEqual(ai.direct(request(self.brief, self.context)), expected)

    @patch.object(ai, "_complete")
    def test_rejects_free_text_extra_keys_and_unrelated_operations(self, complete):
        invalid = [None, "rescore prism", ["rescore prism"], {"commands": "rescore prism"},
                   {"commands": ["rescore prism"], "note": "suggestion"}]
        invalid.extend({"commands": lines} for lines in (
            [], [1], [["rescore prism"]], ["rescore prism", "rescore ice"],
            ["rescore prism", "master 50%"], ["rescore ice\nshow name Surprise"],
            ["rescore ice\n"], ["Rescore prism"], ["rescore unknown"],
            ["fixtures 1 remove"], ["start arena"], ["executor 1 go"]))
        for reply in invalid:
            complete.return_value = reply
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(request(self.brief, self.context))

    @patch.object(ai, "_complete")
    def test_only_the_exact_header_selects_the_style_workflow(self, complete):
        complete.return_value = {"commands": ["master 50%"]}
        brief = "Set master to 50%"
        for context in (SUMMARY + "\n" + self.context, self.context.replace("v1", "v2")):
            self.assertEqual(ai.direct(request(brief, context)), {"commands": ["master 50%"]})
        with self.assertRaises(ai.ModelError):
            ai.direct(request(brief, self.context))

    @patch.object(ai, "_complete")
    def test_rejects_invalid_requests_before_consulting_a_model(self, complete):
        for data in [
            request(self.brief, self.prefix + "  "),
            request(self.brief, self.context.ljust(6001)),
            request(self.brief, self.context + "\x00"),
            request("a" * 1601, self.context),
            request("Enable hardware", self.context),
            request("Trigger executor 3", self.context),
            {**request(self.brief, self.context), "commands": ["rescore prism"]},
        ]:
            with self.subTest(brief=data["brief"][:40]), self.assertRaises(ValueError):
                ai.direct(data)
        complete.assert_not_called()


class ProductionSectionsTests(unittest.TestCase):
    prefix = "Production sections v1\n"
    summary = ("Equipment {\"moving_head\":192,\"strip\":80}\n"
               "Tempo 128 BPM, 32 cues, 2 locked.\n")
    rows = ("1 | opening | cues 1-2 | energy 18\n"
            "2 | groove | cues 3-6 | energy 65\n"
            "3 | drop | cues 7-8 | energy 98")
    context = prefix + "Sections 3\n" + summary + rows
    brief = "Start with a candlelit duet, keep the groove and release into a bright festival drop."

    @patch.object(ai, "HTTPConnection")
    def test_lm_studio_packet_keeps_order_and_scopes_styles_to_supplied_sections(self, connect):
        conn = connect.return_value
        packet = {"choices": [{"message": {"content": '{"styles":["velvet","keep","prism"]}'}}]}
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: json.dumps(packet).encode())
        result = ai.direct(request(self.brief, self.context), override="section-test")
        self.assertEqual(result, {"styles": ["velvet", "keep", "prism"]})
        sent = json.loads(conn.request.call_args.args[2])
        self.assertEqual(sent["model"], "section-test")
        system, user = sent["messages"]
        self.assertEqual((system["role"], user["role"]), ("system", "user"))
        for evidence in (self.brief, self.context):
            self.assertIn(evidence, user["content"])
            self.assertNotIn(evidence, system["content"])
        self.assertIn("exactly 3", system["content"])
        response = sent["response_format"]["json_schema"]
        self.assertTrue(response["strict"])
        schema = response["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["styles"])
        self.assertEqual(set(schema["properties"]), {"styles"})
        styles = schema["properties"]["styles"]
        self.assertEqual((styles["minItems"], styles["maxItems"]), (3, 3))
        expected = "prism nocturne inferno chrome lagoon candy velvet ice keep".split()
        self.assertCountEqual(styles["items"]["enum"], expected)
        self.assertCountEqual(re.findall(r"^([a-z]+) = .+$", system["content"], re.M), expected)
        # The loopback parser also rejects a duplicate key before scope validation.
        packet["choices"][0]["message"]["content"] = '{"styles":[],"styles":["velvet","keep","prism"]}'
        with self.assertRaises(ai.ModelError):
            ai.direct(request(self.brief, self.context))

    @patch.object(ai, "_complete")
    def test_section_order_restates_scene_names_and_locks_beside_the_brief(self, complete):
        context = self.prefix + "Sections 3\n" + self.summary + (
            "1 | build+suspense | fixed style lagoon | cues 1-6\n"
            "2 | finale | cues 7-9\n"
            "3 | outro | fully locked | cue 10")
        complete.return_value = {"styles": ["lagoon", "candy", "keep"]}
        ai.direct(request(self.brief, context))
        msg = complete.call_args.args[0]["messages"][1]["content"]
        self.assertIn("Order: 1 build+suspense (pinned exception), 2 finale, 3 outro fixed keep", msg)
        self.assertTrue(msg.endswith(self.brief))

    @patch.object(ai, "_complete")
    def test_exact_section_count_limits_and_explicit_repetition(self, complete):
        for n in (1, 16):
            with self.subTest(n=n):
                context = self.prefix + f"Sections {n}\n" + self.summary + "\n".join(
                    f"{i} | groove | cue {i} | energy 50" for i in range(1, n + 1))
                complete.return_value = {"styles": ["chrome"] * n}
                self.assertEqual(ai.direct(request("Cold steel throughout", context)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
                styles = schema["properties"]["styles"]
                self.assertEqual((styles["minItems"], styles["maxItems"]), (n, n))

    @patch.object(ai, "_complete")
    def test_rejects_untrusted_replies_even_without_constrained_decoding(self, complete):
        good = ["velvet", "keep", "prism"]
        for reply in (None, good, {"styles": None}, {"styles": "ice"}, {"commands": ["rescore candy"]},
                      {"styles": good, "commands": ["master 100%"]}, {"styles": good[:-1]},
                      {"styles": good + ["keep"]}):
            complete.return_value = reply
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(request(self.brief, self.context))
        for invalid in (None, 1, [], {}, "", "prism\n", "KEEP", "unknown", "master 100%", "executor 1 go"):
            complete.return_value = {"styles": ["nocturne", invalid, "ice"]}
            with self.subTest(invalid=invalid), self.assertRaises(ai.ModelError):
                ai.direct(request(self.brief, self.context))

    @patch.object(ai, "_complete")
    def test_invalid_counts_rows_and_live_operations_never_reach_provider(self, complete):
        for bad in ("", "Sections 0", "Sections 17", "Sections 03", "Sections 3.0", "Sections 3 extra",
                    "Sections 4", "Sections 2", "Sections " + "9" * 5000):
            context = self.prefix + bad + "\n" + self.summary + self.rows
            with self.subTest(header=bad[:25]), self.assertRaises(ValueError):
                ai.direct(request(self.brief, context))
        for bad_rows in ("", "1 | opening\n2 |  \n3 | drop", self.rows.replace("2 |", "1 |"),
                         self.rows.replace("2 |", "3 |").replace("3 | drop", "2 | drop"),
                         self.rows + "\n4 | outro | cue 9"):
            with self.subTest(rows=bad_rows), self.assertRaises(ValueError):
                ai.direct(request(self.brief, self.prefix + "Sections 3\n" + self.summary + bad_rows))
        for brief in ("Arm hardware", "Enable output", "Trigger executor 3", "Fire playback 1", " "):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.context))
        complete.assert_not_called()

    def test_route_rechecks_section_count_before_accepting_a_fallback(self):
        import model_routes as routes

        book = routes.RouteBook()
        choices = [{"provider": "lmstudio", "model": name} for name in ("primary", "backup")]
        session = book.configure({"action": "select", "choices": choices})
        envelope = {"route": session["route"], "input": request(self.brief, self.context)}
        intended = {"styles": ["velvet", "keep", "prism"]}
        with patch.object(routes.api, "complete") as complete:
            complete.side_effect = [{"styles": ["prism"]}, intended]
            reply = book.request(envelope, ai.direct, ai.ModelError)
            self.assertTrue(reply["fallback"])
            self.assertEqual(reply["result"], intended)
            self.assertEqual([call.args[1] for call in complete.call_args_list], ["primary", "backup"])
            complete.side_effect = [None, {"styles": ["ice", "prism", "master 100%"]}]
            with self.assertRaisesRegex(ai.ModelError, "Primary and fallback failed"):
                book.request(envelope, ai.direct, ai.ModelError)


class ProductionSectionsWithWallTests(unittest.TestCase):
    prefix = "Production sections v2\n"
    context = (prefix + "Sections 3\n128 BPM\n"
               "1 | intro | fixed style velvet | cues 1-2 | fixed wall gold-dust\n"
               "2 | build+suspense | cues 3-6 | wall unavailable\n"
               "3 | drop | fully locked | cues 7-8 | wall available")
    brief = "Build tension with cinematic light, then bring a ring of petals onto the screen at the drop."
    result = {"styles": ["velvet", "nocturne", "keep"], "wall": ["gold-dust", "keep", "crown"]}

    @patch.object(ai, "HTTPConnection")
    def test_two_strict_arrays_share_one_musical_pass(self, connect):
        conn = connect.return_value
        msg = {"content": json.dumps(dict(reversed(list(self.result.items()))))}
        packet = {"choices": [{"message": msg}]}
        conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: json.dumps(packet).encode())
        reply = ai.direct(request(self.brief, self.context), override="joint-test")
        self.assertEqual(reply, self.result)
        self.assertEqual(list(reply), ["styles", "wall"])
        conn.request.assert_called_once()
        sent = json.loads(conn.request.call_args.args[2])
        self.assertEqual(sent["model"], "joint-test")
        system, user = (m["content"] for m in sent["messages"])
        self.assertNotIn(self.context, system)
        self.assertNotIn(self.brief, system)
        self.assertIn(self.context, user)
        self.assertTrue(user.endswith(self.brief))
        self.assertIn("Order: 1 intro fixed style velvet fixed wall gold-dust, "
                      "2 build+suspense fixed wall keep, 3 drop fixed style keep", user)
        self.assertIn("existing flash events remain", system)
        fmt = sent["response_format"]["json_schema"]
        schema = fmt["schema"]
        self.assertTrue(fmt["strict"])
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["styles", "wall"])
        self.assertEqual(set(schema["properties"]), {"styles", "wall"})
        for key, choices in (
            ("styles", "prism nocturne inferno chrome lagoon candy velvet ice keep"),
            ("wall", "keep follow contrast rest eclipse arcade gold-dust gravity skyline aurora silk battens "
                     "slipstream rotor blades prism umbra vault duplex crown"),
        ):
            array = schema["properties"][key]
            self.assertEqual((array["minItems"], array["maxItems"]), (3, 3))
            self.assertCountEqual(array["items"]["enum"], choices.split())
            for token in choices.split():
                self.assertIn(token + " = ", system)
        msg["content"] = '{"wall":[],"wall":["rest","keep","crown"],"styles":["keep","keep","keep"]}'
        with self.assertRaises(ai.ModelError):
            ai.direct(request(self.brief, self.context))

    @patch.object(ai, "_complete")
    def test_single_lane_changes_and_full_schedule(self, complete):
        for n in (1, 16):
            context = self.prefix + f"Sections {n}\n" + "\n".join(
                f"{i} | groove | cue {i} | wall available" for i in range(1, n + 1))
            for style, wall in (("keep", "contrast"), ("keep", "rest"), ("prism", "keep"), ("chrome", "follow")):
                with self.subTest(n=n, style=style, wall=wall):
                    complete.return_value = {"styles": [style] * n, "wall": [wall] * n}
                    self.assertEqual(ai.direct(request(self.brief, context)), complete.return_value)

    @patch.object(ai, "_complete")
    def test_old_clients_and_malformed_or_partial_drafts(self, complete):
        # A single-lane answer can never silently bypass cross-track review.
        bad = [None, [], {}, {"styles": self.result["styles"]}, {"wall": self.result["wall"]},
               {**self.result, "commands": ["master 100%"]}]
        for key, tokens in self.result.items():
            for malformed in (None, "keep", [], tokens[:-1], tokens + ["keep"]):
                bad.append({**self.result, key: malformed})
            other = "velvet" if key == "wall" else "follow"
            for invalid in (None, True, 4, [], {}, "Crown", "keep\n", other, "laser", "executor 1 go"):
                bad.append({**self.result, key: [*tokens[:2], invalid]})
        for value in bad:
            complete.return_value = value
            with self.subTest(value=value), self.assertRaises(ai.ModelError):
                ai.direct(request(self.brief, self.context))
        complete.return_value = self.result
        with self.assertRaises(ai.ModelError):
            ai.direct(request(self.brief, self.context.replace("v2", "v1")))

    @patch.object(ai, "_complete")
    def test_misaligned_sections_and_live_actions_never_reach_a_provider(self, complete):
        for context in (self.context.replace("Sections 3", "Sections 17"),
                        self.context.replace("Sections 3", "Sections 2"), self.context.replace("2 |", "1 |"),
                        self.context.replace("Sections 3", "Sections 03")):
            with self.subTest(context=context), self.assertRaises(ValueError):
                ai.direct(request(self.brief, context))
        with self.assertRaises(ValueError):
            ai.direct(request("Trigger executor 3", self.context))
        complete.assert_not_called()

    def test_fallback_cannot_mix_partial_answers(self):
        import model_routes as routes

        book = routes.RouteBook()
        choices = [{"provider": "lmstudio", "model": name} for name in ("key", "cover")]
        route = book.configure({"action": "select", "choices": choices})["route"]
        envelope = {"route": route, "input": request(self.brief, self.context)}
        with patch.object(routes.api, "complete") as complete:
            partial = {"styles": ["keep"] * 3, "wall": ["keep"]}
            complete.side_effect = [partial, self.result]
            reply = book.request(envelope, ai.direct, ai.ModelError)
            self.assertTrue(reply["fallback"])
            self.assertEqual(reply["result"], self.result)
            complete.side_effect = [partial, {"wall": self.result["wall"]}]
            with self.assertRaisesRegex(ai.ModelError, "Primary and fallback failed"):
                book.request(envelope, ai.direct, ai.ModelError)


@patch.object(ai, "_complete")
class TestIndividualTiming(unittest.TestCase):
    def test_cue_scope_and_exact_overrides(self, complete):
        for phrase, commands in [
            ("On cue 2, delay color on fixtures 1-3 until 60%", ["cue 2 timing fixture 1-3 color 60 100 smooth"]),
            ("Snap iris on fixture 4 at 30%", ["cue current timing fixture 4 iris 30 30 hold"]),
            ("cue 2 timing fixture 2,4 pan 0.2s 1.5s out", ["cue 2 timing fixture 2,4 pan 0.2s 1.5s out"]),
            ("cue 2 timing fixture 2 all clear", ["cue 2 timing fixture 2 all clear"]),
            ("On cue 3, fan pan left to right across fixtures 1-6 by 45%", ["cue 3 timing fixture 1-6 pan fan left 45"]),
            ("Score pan on fixtures 1-4", ["cue current timing fixture 1-4 pan score"]),
            ("cue 2-4 timing fixture 2-5 framing 0b 1b linear\ncue 3 timing fixture 1 gobo clear",
             ["cue 2-4 timing fixture 2-5 framing 0b 1b linear", "cue 3 timing fixture 1 gobo clear"]),
            ("On cue current, snap color on the selected fixture at 75%", ["cue current timing fixture 3 color 75 75 hold"]),
        ]:
            with self.subTest(phrase=phrase):
                complete.return_value = {"commands": commands}
                self.assertEqual(ai.direct(request(phrase)), {"commands": commands})
        for wrong in ("cue 3 timing fixture 2 pan 0 50 smooth", "cue 2 timing fixture 3 pan 0 50 smooth",
                      "cue 2 timing fixture 2 pan 0 60 smooth", "fixtures 2 pan 50", "cue 2 timing preset drift"):
            complete.return_value = {"commands": [wrong]}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request("cue 2 timing fixture 2 pan 0 50 smooth"))

    def test_rejects_fixture_timing_errors_before_model(self, complete):
        for bad in ("cue 2 timing fixture 1-15 pan 0 30 out", "cue 5 timing fixture 2 iris 0 100 out",
                    "cue 1 timing fixture 3 tilt 0b 50% in", "cue 1 timing fixture 1 trigger go",
                    "cue 1 timing fixture 1 pan 0 50 smooth\nfixtures 1 remove"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(request(bad))
        complete.assert_not_called()


class ShowPlanTests(unittest.TestCase):
    @patch.object(ai, "_complete")
    def test_four_blade_framing_and_shared_beam_commands(self, complete):
        brief = "cue drop layer lead frame portrait, blade left 15%, blade left angle -10, frame rotate -12"
        for command in (brief, "palette 1 beam frame cuts 12 0 30 10, frame angles 10 0 -10 0",
                        "executor 2 step 1 layer lead frame letterbox", "fixtures 1-2 frame box, blade left angle -8"):
            complete.return_value = {"commands": [command]}
            self.assertEqual(ai.direct(request(command))["commands"], [command])
            self.assertIn("top right bottom left", complete.call_args.args[0]["messages"][0]["content"])
        complete.return_value = {"commands": ["fixtures 1 frame rotate -18"]}
        self.assertEqual(ai.direct(request("Rotate the frame of fixture 1 to -18 degrees"))["commands"],
                         ["fixtures 1 frame rotate -18"])
        for wrong in ("fixtures 1 rotation -18", "cue current layer lead frame rotate -18"):
            complete.return_value = {"commands": [wrong]}
            with self.assertRaises(ai.ModelError):
                ai.direct(request("Rotate the frame of fixture 1 to -18 degrees"))
        for wrong in ("frame box", "frame rotate 91", "blade right 101%", "blade top angle -31"):
            complete.return_value = {"commands": ["cue drop layer lead " + wrong]}
            with self.assertRaises(ai.ModelError):
                ai.direct(request(brief))

    @patch.object(ai, "_complete")
    def test_aperture_and_frost_are_independent_from_the_ring_gobo(self, complete):
        brief = "cue drop layer lead iris 85%, frost 15%"
        complete.return_value = {"commands": [brief]}
        self.assertEqual(ai.direct(request(brief))["commands"], [brief])
        for wrong in ("gobo iris, frost 15%", "iris 0%, frost 15%", "iris 85%, frost 105%"):
            complete.return_value = {"commands": ["cue drop layer lead " + wrong]}
            with self.assertRaises(ai.ModelError):
                ai.direct(request(brief))
        command = "palette 1 beam iris 15%, frost 10%"
        complete.return_value = {"commands": [command]}
        self.assertEqual(ai.direct(request(command))["commands"], [command])

    @patch.object(ai, "_complete")
    def test_incoming_stack_rules_are_exact_saved_settings(self, complete):
        for brief, expected in [
            ("Cue 2 trigger go", "cue 2 trigger go"),
            ("Set cue 2 to manual GO", "cue 2 trigger go"),
            ("Clear the trigger for cue 2", "cue 2 trigger go"),
            ("Set cues 2 through 4 to advance after 3.5 seconds", "cue 2-4 trigger time 3.5"),
            ("Set cue 3 to 2.5 seconds after the previous GO", "cue 3 trigger time 2.5"),
            ("Make cue 3 follow the previous fade by .5 seconds", "cue 3 trigger follow 0.5"),
            ("Set cue 3 to follow 0.25 seconds after the previous fade", "cue 3 trigger follow 0.25"),
            ("Cue current trigger follow 0", "cue current trigger follow 0"),
            ("Set the drops to trigger after 8 beats", "cue drop trigger beats 8"),
            ("Cue 4 trigger hit kick 65%", "cue 4 trigger hit kick 65%"),
            ("Set cue 2 to trigger on a hi-hat at 65.5 percent", "cue 2 trigger hit hat 65.5%"),
            ('Set cue "First drop" to trigger on snare at 80%', 'cue "First drop" trigger hit snare 80%'),
            ("Make every cue trigger on bass at 25%", "cue all trigger hit bass 25%"),
            ("Set cue 3 to 8 beats", "cue 3 trigger beats 8"),
            ("Use a follow of 1.5 seconds for cues 2 through 5", "cue 2-5 trigger follow 1.5"),
            ("wait for the next kick at 60% before cue 5", "cue 5 trigger hit kick 60%"),
            ("Please set a 1.5-second follow on cues 2 to 5.", "cue 2-5 trigger follow 1.5"),
            ("Make cue 5 wait for the next hi-hat above 50 percent", "cue 5 trigger hit hat 50%"),
            ("For cues 2-4, use a follow time of 1.25 s", "cue 2-4 trigger follow 1.25"),
            ("Use manual GO for cues 2-4", "cue 2-4 trigger go"),
            ("Use a 60% snare trigger before cue 4", "cue 4 trigger hit snare 60%"),
            ("Wait 8 beats before cue 2", "cue 2 trigger beats 8"),
            ("Wait 2 seconds before cue 3", "cue 3 trigger time 2"),
            ('Use a follow of 2 seconds for cue "Cues 2 through 5"', 'cue "Cues 2 through 5" trigger follow 2'),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [expected]}
                self.assertEqual(ai.direct(request(brief)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                pattern = schema["items"]["pattern"]
                self.assertTrue(re.fullmatch(pattern, json.dumps(expected)[1:-1]))
                self.assertFalse(re.fullmatch(pattern, "cue 2 go"))
                self.assertFalse(re.fullmatch(pattern, "cue 2 layer lead kick"))

    @patch.object(ai, "_complete")
    def test_spoken_stack_scope_and_condition_cannot_be_partial_or_substituted(self, complete):
        for brief in [
            "Wait for the next kick before cue 5",
            "Wait for the next kick at 60 before cue 5",
            "Wait for the next kick at 60%",
            "Wait for the next bass at 101% before cue 4",
            "Wait for a hi-hat at 0% before cue 4",
            "Wait for the next snare at 70% before cue 0",
            "Wait for the next kick at 60% before cue 2 then trigger cue 3",
            "Use a follow of 1.5 seconds for cues 2 through 5 and 7",
            "Use a follow of 1.5 seconds for cues 5 through 2",
            "Use a follow of 1.5 seconds for cues 2 through 513",
            "Use a follow of 1.5 seconds for cues 2 through 5 and remove cue 3",
            "Use a follow of -1 seconds on cue 2",
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()
        for wrong in ["cue 2 trigger follow 1.5", "cue 2-5 trigger time 1.5", "cue 2-6 trigger follow 1.5",
                      "cue 2-5 trigger follow 1.25", "cue 2-5 trigger follow 1.5\ncue 4 trigger go"]:
            with self.subTest(line=wrong), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [wrong]}
                ai.direct(request("Use a follow of 1.5 seconds for cues 2 through 5"))

    @patch.object(ai, "_complete")
    def test_never_accepts_launches_or_substitutes_other_cue_actions(self, complete):
        for brief in [
            "Trigger cue 2", "Go cue 2 now", "Fire the next cue", "Launch cue 3", "Cue 2 GO",
            "Cue 2 trigger go now", "Cue 2 trigger time 0.049", "Cue 2 trigger follow -1",
            "Cue 2 trigger time 7201", "Cue 3 trigger follow 7200.1", "Cue 2 trigger beats 0.12",
            "Cue 3 trigger beats 1025", "Cue 4 trigger hit snare 0%", "Cue 4 trigger hit bass 101%",
            "Cue 4 trigger hit kick 60", "Cue 4 trigger hit treble 80%", "Cue 4 trigger hit kick 80% and launch",
            "Set every cue to trigger after 8 beats then go", "Cue 4 trigger time 3; cue 4 GO",
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()
        for wrong in ["cue 4 trigger hit bass 65%", "cue 4 trigger hit kick 66%", "cue all trigger hit kick 65%",
                      "cue 4 trigger go", "cue 4 layer lead kick", "cue 4 go", "cue 4 trigger hit kick 65%\ngo"]:
            with self.subTest(result=wrong), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [wrong]}
                ai.direct(request("Set cue 4 to trigger on the kick at 65%"))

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
    def test_explicit_layer_names_are_data_even_when_they_match_an_effect_or_group(self, complete):
        original = 'cue "First drop" layer "Wash" target center'
        for brief, line in [
            ('Cue "First drop" layer "Wash" target center', original),
            ('Set cue "First drop" layer "Wash" target to the center group.', original),
            ('Please change cue “First drop” layer “Wash” to target centre.', original),
            ('Cue "Floor FX" layer "Center (B)" target wings', 'cue "Floor FX" layer "Center (B)" target wings'),
            ('Cue "1" layer "all" target truss', 'cue "1" layer "all" target truss'),
            ('Cue "First drop" layer 2 mute', 'cue "First drop" layer 2 mute'),
            ('Cue 2 layer "Wash" to amber and teal, half speed', 'cue 2 layer "Wash" amber and teal, half speed'),
            ('Cue 1-3 layer wings target center', 'cue 1-3 layer wings target center'),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [line]}
                self.assertEqual(ai.direct(request(brief)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], json.dumps(line)[1:-1]))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "cue 1 layer center wash"))
        for draft in [
            ['cue 1 layer center wash'], ['cue 1 layer "Wash" target center'],
            ['cue "First drop" layer all target center'], ['cue "First drop" layer "Wash" target wings'],
            ['cue "First drop" layer "Wash" wash'], [json.dumps(original)[1:-1]], [original, original],
            [original, "master 100%"], [original + "\nmaster 100%"],
        ]:
            with self.subTest(draft=draft), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": draft}
                ai.direct(request(original))
        complete.reset_mock()
        for target in ("target", "target blue", "target to uplights", "target center; master 100%"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                ai.direct(request('Cue "First drop" layer "Wash" ' + target))
        complete.assert_not_called()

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
            ("Add laser tunnel at drop for 6 seconds with 16 rays, chase phrasing and spectrum 55%",
             ["fx add laser drop 6", "fx last pattern tunnel", "fx last rays 16",
              "fx last phrasing chase", "fx last spectrum 55%"]),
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

    @patch.object(ai, "_complete")
    def test_programming_and_geometry_drafts_only(self, complete):
        for brief, commands in [
            ("Program a festival desk on page 3", ["desk festival page 3"]),
            ("desk winter", ["desk winter"]),
            ("Make a club playback page", ["desk club"]),
            ("Start arena then create a theatre desk", ["start arena", "desk theatre"]),
            ("Use cue 2 on executor 1, loop a stack of cues 1-4 on executor 2 every 2 beats",
             ["executor 1 cue 2", "executor 2 stack 1-4", "executor 2 mode loop", "executor 2 beat 2"]),
            ("Set playback 4 to 65% level, attack 0.2, release 1 and blend htp",
             ["executor 4 level 65%", "executor 4 attack 0.2", "executor 4 release 1", "executor 4 blend htp"]),
            ("Give slot 8 exclusive group 2 and motion on", ["executor 8 exclusive 2", "executor 8 motion on"]),
            ("Name executor 5 Nightfall", ["executor 5 name Nightfall"]),
            ("Remove executor 12", ["executor 12 remove"]),
            ("Executor 2 step 3 layer lead ice and gold, half speed",
             ["executor 2 step 3 layer lead ice and gold, half speed"]),
            ("On playback 6 step all mute layer 2", ["executor 6 step all layer 2 mute"]),
            ("Add an amber house 6 wide 4 high 5 deep. Place at 9 2 6.",
             ["set add house", "set last size 6 4 5", "set last position 9 2 6", "set last color amber"]),
            ("Add a vertical truss and duplicate it", ["set add truss", "set last rotation 0 0 90", "set last duplicate"]),
            ("Anchor piece 3 to fixture 7, offset 0 0.25 0", ["set 3 anchor fixture 7", "set 3 position 0 0.25 0"]),
            ("Duplicate piece 1 then position the last at 2 3 4", ["set 1 duplicate", "set last position 2 3 4"]),
            ("Remove set piece 3", ["set 3 remove"]),
            ("Build a platform and add steps", ["set add box", "set add stairs"]),
            ("Add a wall and attach a cylinder to fixture 8", ["set add panel", "set add cylinder", "set last anchor fixture 8"]),
            ("Create a festival desk and add a house", ["desk festival", "set add house"]),
            ("Add a truss and a house", ["set add truss", "set add house"]),
            (("desk festival page 2\nexecutor 17 stack 1-4\nexecutor 17 name Four corners\n"
             "executor 17 mode loop\nexecutor 17 beat 2\nexecutor 17 level 75%\nexecutor 17 blend htp\n"
             "executor 17 step 2 layer lead teal and amber, half speed"),
             ["desk festival page 2", "executor 17 stack 1-4", "executor 17 name Four corners",
              "executor 17 mode loop", "executor 17 beat 2", "executor 17 level 75%", "executor 17 blend htp",
              "executor 17 step 2 layer lead teal and amber, half speed"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": commands}
                self.assertEqual(ai.direct(request(brief)), {"commands": commands})

    @patch.object(ai, "_complete")
    def test_song_page_requires_explicit_song_request_and_correct_destination(self, complete):
        for brief in ("Design a playback page for this song on page 5", "Design a song desk page 5",
                      "Program desk song page 5"):
            with self.subTest(brief=brief):
                complete.return_value = {"commands": ["desk song page 5"]}
                self.assertEqual(ai.direct(request(brief)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "desk song page 1"))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "desk winter page 5"))
        for brief in ("Design a playback page 5", "Design a winter desk page 5 for this song"):
            with self.subTest(brief=brief), self.assertRaises(ai.ModelError):
                ai.direct(request(brief))

    @patch.object(ai, "_complete")
    def test_playback_and_set_scope_are_constrained(self, complete):
        for brief, command in [
            ("Executor 1 level 60%", "executor 2 level 60%"),
            ("Executor 1 level 60%", "executor 1 remove"),
            ("Executor 1 level 60%", "executor 1 go"),
            ("Program a theatre desk page 3", "desk theatre page 1"),
            ("Program a theatre desk page 3", "desk winter page 3"),
            ("Executor 1 step 3 layer lead teal", "executor 1 step 2 layer lead teal"),
            ("Executor 1 step 3 layer lead teal", "executor 1 step 3 layer all teal"),
            ("Executor 1 step 3 layer lead teal", "cue 3 layer lead teal"),
            ("Make a blue house", "set clear"),
            ("Make a blue house", "set add cylinder"),
            ("Add a house", "set last position 0 0 0\nmaster 100%"),
            ("Set piece 5 size 1 2 3", "set 3 size 1 2 3"),
            ("Duplicate piece 1", "set 1 remove"),
            ("Remove executor 2", "executor 2 release"),
        ]:
            with self.subTest(brief=brief, command=command), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [command]}
                ai.direct(request(brief))

    @patch.object(ai, "_complete")
    def test_refuses_control_and_out_of_bounds_targets_before_model_inference(self, complete):
        for brief in ("Go executor 1", "trigger playback 9", "fire slot 2", "executor 3 flash hardware",
                      "Start executor 1", "Executor 1 go", "Desk winter page 9", "Design a song desk page 0", "executor 65 cue 1",
                      "executor 3 step 33 layer lead red"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_geometry_followup_preserves_original_draft_without_triggering_timeline_changes(self, complete):
        previous = "\nPrevious draft:\nset add house\nset last color teal"
        complete.return_value = {"commands": ["set add house", "set last color gold"]}
        result = ai.direct(request("Actually use gold", SUMMARY + previous))
        self.assertEqual(result["commands"][-1], "set last color gold")
        self.assertIn(previous.strip(), complete.call_args.args[0]["messages"][-1]["content"])

    @patch.object(ai, "_complete")
    def test_repairs_split_palettes_missing_values_and_out_of_order_stack(self, complete):
        target = "executor 4 step 2 layer 1 "
        brief = "Change executor 4 step 2 layer 1 to teal and amber at half speed."
        for fragments in (["half speed", "#0080ff", "#ff6177"], ["half speed"], ["teal and amber"]):
            with self.subTest(fragments=fragments):
                complete.return_value = {"commands": [target + part for part in fragments]}
                line = target + "teal and amber, half speed"
                self.assertEqual(ai.direct(request(brief)), {"commands": [line]})
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], line))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], target + "#0080ff"))

        stack = ["executor 17 stack 1-4", "executor 17 mode loop"]
        for commands in (stack[::-1], stack[:1], stack[1:]):
            complete.return_value = {"commands": commands}
            self.assertEqual(ai.direct(request("Make executor 17 loop through cues 1 to 4.")), {"commands": stack})

        complete.return_value = {"commands": ["executor 3 level 65%", "executor 3 cue 2"]}
        self.assertEqual(ai.direct(request("Set executor 3 level 65% and copy cue 2"))["commands"],
                         ["executor 3 cue 2", "executor 3 level 65%"])

    @patch.object(ai, "_complete")
    def test_house_uses_defaults_without_copying_dimensions_from_reference(self, complete):
        brief = "Add a house to the set named Main building."
        complete.return_value = {"commands": ["set add house 1", "set last position 11.04 0.42 17.64",
                                              "set last size 7.68 0.84 6.72", "set last name Main building"]}
        context = SUMMARY + "\nPiece 1 box at 11.04 0.42 17.64"
        self.assertEqual(ai.direct(request(brief, context)), {"commands": ["set add house Main building"]})
        payload = complete.call_args.args[0]
        self.assertNotIn("11.04", payload["messages"][-1]["content"])
        pattern = payload["response_format"]["json_schema"]["schema"]["properties"]["commands"]["items"]["pattern"]
        self.assertNotIn("position", pattern)
        self.assertNotIn("size", pattern)
        for extra in ["set 1 position 1 2 3", "set last size 1 2 3\nmaster 100%", "set clear", "executor 1 go"]:
            with self.subTest(extra=extra), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": ["set add house", extra]}
                ai.direct(request(brief))

    @patch.object(ai, "_complete")
    def test_shared_palette_commands_are_restricted_to_named_actions(self, complete):
        for brief, command in [
            ("Store a color palette named Arctic from cue 2 layer 1", "palette color store Arctic from cue 2 layer 1"),
            ("Link palette 1 to cues 1 through 4 layer lead", "palette 1 link cue 1-4 layer lead"),
            ("Link palette 2 to executor 4 step all layer 1", "palette 2 link executor 4 step all layer 1"),
            ("Set shared palette 01 color to teal and amber", "palette 1 color teal and amber"),
            ("Set shared palette 1 color to teal and amber", "palette 1 color teal and amber"),
            ("Change palette 1 movement to opening fan and half speed", "palette 1 move opening fan, half speed"),
            ("Set palette 1 beam zoom 6 and gobo bars", "palette 1 beam zoom 6, gobo bars"),
            ("Set palette 4 intensity to 60%", "palette 4 level 60%"),
            ("Set palette 2 group to fixtures 2-5,8", "palette 2 group fixtures 2-5,8"),
            ("Set palette 1 color triadic using teal", "palette 1 color teal, triadic"),
            ("Set palette 6 level 85%, signal kick, amount 60%", "palette 6 level 85%, signal kick, amount 60%"),
            ("Set palette 6 intensity to 85% on the kick at 60%", "palette 6 level 85%, signal kick, amount 60%"),
            ("Move palette 08 downstage by 1.5 metres", "palette 8 point downstage 1.5"),
            ("Set palette 8 point 2 meters left", "palette 8 point left 2"),
            ("Change palette 3 point to 12 0 6", "palette 3 point 12 0 6"),
            ("Update palette 3 from cue 1 layer 2", "palette 3 update from cue 1 layer 2"),
            ("Duplicate palette 2", "palette 2 duplicate"),
            ("Rename palette 3 to Cool Face", "palette 3 name Cool Face"),
            ("Unlink palette 2", "palette 2 unlink"),
            ("Unlink palette 2 from cue 3 layer 2", "palette 2 unlink cue 3 layer 2"),
            ("Remove palette 2", "palette 2 remove"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [command]}
                self.assertEqual(ai.direct(request(brief)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], command))
                self.assertEqual(schema["maxItems"], 1)

    @patch.object(ai, "_complete")
    def test_no_cross_target_or_unqualified_shared_edits(self, complete):
        for brief, line in [
            ("Remove palette 1", "palette 2 remove"),
            ("Store a color palette named Sky", "palette beam store Sky"),
            ("Set shared palette 1 to teal and amber", "palette 1 color red"),
            ("Link palette 1 to cue 1-3 layer lead", "palette 1 link cue all layer lead"),
            ("Link palette 1 to executor 4 step 2 layer 1", "palette 1 link executor 4 step 4 layer 1"),
            ("Link palette 1 to executor 4 step 2 layer 1", "palette 1 link executor 4 step 2 layer 2"),
            ("Unlink palette 1 from cue 3 layer lead", "palette 1 unlink"),
            ("Rename palette 1 to Ocean", "palette 1 remove"),
            ("Link palette 2 to executor 4 step all layer lead", "executor 4 go"),
            ("Change palette 2 beam zoom to 8", "cue 1 layer lead zoom 8"),
        ]:
            with self.subTest(brief=brief), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [line]}
                ai.direct(request(brief))
        complete.reset_mock()
        for brief in ("Do not remove palette 1", "Link palette 0 to cue 2 layer 1", "Remove palette 257",
                      "Link palette 3 to executor 66 step 3 layer 1", "Link palette 1 to cue 0 layer 1"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_store_always_precedes_linking_last_and_cannot_be_omitted(self, complete):
        brief = "Store a shared color palette called Arctic and link it to the lead layer of every cue"
        commands = ["palette color store Arctic", "palette last link cue all layer lead"]
        complete.return_value = {"commands": commands[::-1]}
        self.assertEqual(ai.direct(request(brief)), {"commands": commands})
        for fragment in commands:
            with self.subTest(fragment=fragment), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [fragment]}
                ai.direct(request(brief))


class BalancePlanTests(unittest.TestCase):
    wall: ClassVar = {"zone": "matrix", "count": 128, "lit": 128, "level": 35, "share": 80, "clip": 2, "gain": 100, "hue": 0, "saturation": 100}
    rows: ClassVar = [wall, dict(wall, zone="strip", hue=10, share=12), dict(wall, zone="heads", share=8)]
    show = (SUMMARY + "\nBalance zones: all, truss, wings, heads, moving, pixels, matrix, strip"
            "\nCurrent balance: moving gain 70 saturation 100 hue 8 / pixels gain 100 saturation 125 hue 0")

    def balance(self, brief, **overrides):
        context = {"target": "cue 17", "zone": "matrix", "zones": self.rows}
        context.update(overrides)
        return ai.direct(request(brief, "Balance v1\n" + json.dumps(context)))

    @patch.object(ai, "_complete")
    def test_temperature_rotations_use_actual_tint_and_prior_grade(self, complete):
        brief = "Give the video wall a richer, cooler tone without changing its brightness."
        rows = [dict(self.wall, tint=30, hue=20)]
        complete.return_value = {"commands": ["balance cue 17 matrix hue -160 saturation 124"]}
        self.assertEqual(self.balance(brief, zones=rows), complete.return_value)
        for bad in ("hue -25 saturation 124", "hue -160 saturation 80", "gain 95", "hue 175"):
            complete.return_value = {"commands": ["balance cue 17 matrix " + bad]}
            with self.assertRaises(ai.ModelError):
                self.balance(brief, zones=rows)
        for bad in (-1, 360, "red", True):
            with self.assertRaises(ValueError):
                self.balance(brief, zones=[dict(self.wall, tint=bad)])

    @patch.object(ai, "_complete")
    def test_protection_constrains_both_fields_and_overlapping_zones(self, complete):
        for brief, allowed, forbidden in [
            ("Keep the singer clear. Give the video wall a richer, cooler tone without changing its brightness.",
             "matrix hue 160 saturation 132", ["matrix gain 95", "heads hue 15", "strip saturation 112"]),
            ("Make the strips softer and leave the heads alone. Keep the color.",
             "strip gain 55", ["strip hue 25", "strip saturation 85", "heads gain 40"]),
            ("Warm up the wall but leave its saturation unchanged",
             "matrix hue 10", ["matrix saturation 10", "matrix saturation 120 hue 10"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": ["balance cue 17 " + allowed]}
                self.assertEqual(self.balance(brief), complete.return_value)
                for wrong in forbidden:
                    complete.return_value = {"commands": ["balance cue 17 " + wrong]}
                    with self.assertRaises(ai.ModelError):
                        self.balance(brief)
        with self.assertRaises(ValueError):
            self.balance("Keep the pixels, dim the wall to 10%")

    @patch.object(ai, "_complete")
    def test_exact_measured_grade_requests_cannot_change_value_scope_or_zone(self, complete):
        for target, brief, suffix in [
            ("cue 17", "Keep the heads, dim the wall to 20%", "matrix gain 20"),
            ("cue 1-4", "Take 30 degrees of hue off the strips", "strip hue -20"),
            ("cue all", "Set gain to 0%", "matrix gain 0"),
            ("playback 4 step 2", "Set the wall saturation to 200%", "matrix saturation 200"),
            ("playback 4 step 1-3", "Set the wall saturation to 200%", "matrix saturation 200"),
            ("playback 64 step 32", "Set the heads hue to -180 degrees", "heads hue -180"),
            ("playback 4 step all", "Reset the wall", "matrix reset"),
            ("cue 512", "balance cue 512 matrix gain 30 hue -20 saturation 80",
             "matrix gain 30 hue -20 saturation 80"),
        ]:
            with self.subTest(brief=brief):
                cmd = "balance " + target + " " + suffix
                complete.return_value = {"commands": [cmd]}
                self.assertEqual(self.balance(brief, target=target), complete.return_value)
                payload = complete.call_args.args[0]
                schema = payload["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], cmd))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], cmd + " hue 40"))
        for invalid in ("balance cue 17 matrix gain 19", "balance cue 17 heads gain 20",
                        "balance cue all matrix gain 20", "balance cue 17 matrix gain 20 hue -45"):
            complete.return_value = {"commands": [invalid]}
            with self.subTest(invalid=invalid), self.assertRaises(ai.ModelError):
                self.balance("Keep the heads, dim the wall to 20%")

    @patch.object(ai, "_complete")
    def test_measured_creative_balance_uses_the_model_with_bounded_edits(self, complete):
        brief = "Keep the singer clear, make the background less intense and richly saturated"
        output = ["balance cue 17 matrix gain 72 saturation 130", "balance cue 17 strip saturation 115 hue 5"]
        complete.return_value = {"commands": output}
        self.assertEqual(self.balance(brief), complete.return_value)
        payload = complete.call_args.args[0]
        system = payload["messages"][0]["content"]
        self.assertIn('"share":80', system)
        self.assertIn('"clip":2', system)
        self.assertIn(brief, payload["messages"][-1]["content"])
        schema = payload["response_format"]["json_schema"]["schema"]["properties"]["commands"]
        self.assertEqual((schema["minItems"], schema["maxItems"]), (1, 2))
        pattern = schema["items"]["pattern"]
        self.assertFalse(re.fullmatch(pattern, "balance cue 17 heads gain 50"))
        for suffix in ("gain 0", "hue -180", "gain 200 hue 180 saturation 0", "hue 0 gain 100",
                       "saturation 193 gain 75 hue -70"):
            self.assertTrue(re.fullmatch(pattern, "balance cue 17 matrix " + suffix))
        for command in ("balance cue 1 matrix gain 25", "balance cue 17 all gain 50",
                        "balance cue 17 matrix gain 20 gain 60", "balance cue 17 matrix gain 201",
                        "balance cue 17 matrix saturation -5", "balance cue 17 matrix hue -181",
                        "balance cue 17 matrix reset", "balance cue 17 matrix gain 12.5",
                        "balance cue 17 matrix gain 0\nmaster 0%", "playback 4 go", "cue 17 remove"):
            with self.subTest(command=command), self.assertRaises(ai.ModelError):
                self.assertFalse(re.fullmatch(pattern, command))
                complete.return_value = {"commands": [command]}
                self.balance(brief)
        complete.return_value = {"commands": [output[0], "balance cue 17 matrix hue 10"]}
        with self.assertRaises(ai.ModelError):
            self.balance(brief)
        complete.return_value = {"commands": ["balance cue 17 heads gain 110"]}
        with self.assertRaises(ai.ModelError):
            self.balance("Keep the heads, soften the rest")

    @patch.object(ai, "_complete")
    def test_refuses_malformed_measurements_and_unsafe_edits_before_decoding(self, complete):
        for target in ("cue 0", "cue 513", "cue 7-4", "cue 3\nmaster 99%", "playback 0 step 3",
                       "playback 65 step all", "playback 1 step 33", "playback 4 step 0", "playback 4 step 3-1",
                       "playback 4 step 0-3", "playback 4 step 1-33", "playback 4 step 1-3\ncue 1"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                self.balance("Soften the wall", target=target)
        for bad in ({"zone": "ambient"}, {"extra": 4}, {"zones": []}, {"zones": [self.wall, self.wall]},
                    {"zones": "matrix"}, {"zones": [None]}, {"zones": [{"zone": "matrix"}]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.balance("Soften the wall", **bad)
        for field, value in (("count", 8193), ("count", 0), ("lit", 129), ("lit", -1), ("level", True),
                             ("level", 23.5), ("share", 101), ("clip", "2"), ("gain", 201), ("hue", 181),
                             ("saturation", -1), ("zone", "unknown"), ("name", "private scene")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.balance("Soften the wall", zones=[dict(self.wall, **{field: value})])
        for brief in ("Set gain to 201%", "Set hue to 181", "Set gain to 20 degrees", "Set hue to 10%",
                      "Dim the spots to 10%", "balance cue 15 heads reset", "Set saturation to -25%",
                      "Activate lighting", "Launch playback 4", "Send MIDI", "Patch the fixtures"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                self.balance(brief)
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_general_assistant_preserves_balance_scope_and_whole_integer_grades(self, complete):
        for brief, command in [
            ("Balance cue 2 truss gain 85 saturation 110 hue -12",
             "balance cue 2 truss gain 85 saturation 110 hue -12"),
            ("balance playback 5 step 1-2 moving gain 90%", "balance playback 5 step 1-2 moving gain 90"),
            ("Set the wall gain to 25% on cues 2 through 4", "balance cue 2-4 matrix gain 25"),
            ("Dim all strips to 15% in every drop", "balance cue drop strip gain 15"),
            ("Keep the heads, dim the wall to 20%", "balance cue current matrix gain 20"),
            ("Set hue to -15 on overhead for all cues", "balance cue all truss hue -15"),
            ("Set the hue of strips to 30 degrees for this cue", "balance cue current strip hue 30"),
            ("Set gain to 10% across all steps of playback 7", "balance playback 7 step all all gain 10"),
            ("Set the strip saturation to 140% in playback 2 steps 1 through 3",
             "balance playback 2 step 1-3 strip saturation 140"),
            ("Reset balance on the wall for the current cue", "balance cue current matrix reset"),
            ("balance cue climax all reset", "balance cue climax all reset"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [command]}
                self.assertEqual(ai.direct(request(brief, self.show)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                pattern = schema["items"]["pattern"]
                for unrelated in ("master 25%", "group truss 25%", "cue 2 layer 1 level 25%", "executor 2 level 25%"):
                    self.assertFalse(re.fullmatch(pattern, unrelated))

    @patch.object(ai, "_complete")
    def test_general_assistant_combines_edits_and_uses_selected_balance_on_a_correction(self, complete):
        commands = ["balance cue 2 matrix gain 35", "bpm 145"]
        complete.return_value = {"commands": commands}
        result = ai.direct(request("Balance cue 2 matrix gain 35 then set BPM to 145", self.show))
        self.assertEqual(result, complete.return_value)
        complete.return_value = {"commands": ["balance cue 3 matrix gain 50"]}
        context = self.show + "\nPrevious draft:\nbalance cue 3 matrix gain 30"
        self.assertEqual(ai.direct(request("Make it 50%", context)), complete.return_value)
        complete.return_value = {"commands": ["balance cue drop pixels gain 82 saturation 135"]}
        self.assertEqual(ai.direct(request("Balance all drops for richer pixels", self.show)), complete.return_value)
        self.assertIn("moving gain 70 saturation 100 hue 8", complete.call_args.args[0]["messages"][0]["content"])
        for wrong in ("balance cue 1 pixels gain 82", "balance cue drop all gain 82", "master 82%",
                      "balance cue drop pixels gain 82 gain 80", "balance cue drop pixels gain 300"):
            complete.return_value = {"commands": [wrong]}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request("Balance all drops for richer pixels", self.show))

    @patch.object(ai, "_complete")
    def test_general_balance_rejects_missing_zones_invalid_grades_and_unsafe_scopes(self, complete):
        for brief in ("balance cue 2 madeup gain 70", "balance cue 2 spots gain 70",
                      "balance cue 0 strip gain 75", "balance cue 4-2 strip gain 80",
                      "balance cue 2 strip gain 80.5", "balance cue 2 strip gain 201",
                      "balance cue 2 strip gain 10 gain 30", "balance cue 2 strip reset hue 30",
                      "balance playback 2 step 4-1 strip saturation 50", "balance playback 2 step 1-33 strip gain 40",
                      "balance playback 65 step 1-2 strip gain 80", "balance playback 6 strip hue 5",
                      "balance playback 3 step 1 strip hue 5 then launch playback 3"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.show))
        for context in (SUMMARY, SUMMARY + "\nBalance zones: all, invented", SUMMARY + "\nBalance zones: all, all"):
            with self.subTest(context=context), self.assertRaises(ValueError):
                ai.direct(request("balance cue current all gain 20", context))
        complete.assert_not_called()


class TourPlanTests(unittest.TestCase):
    summary: ClassVar = {"source": 48, "destination": 400, "mode": "spatial",
               "sourceGroups": ["truss", "floor", "center", "rim"],
               "destinationGroups": ["wings", "center", "floor", "ambient"]}
    context = "Tour v1\n" + json.dumps(summary)

    @patch.object(ai, "_complete")
    def test_compare_only_measured_touring_choices(self, complete):
        row = {"mode": "spread", "donor": "", "matched": 88, "assigned": 272, "types": 32,
                   "motion": 56, "changes": 19, "unused": 128, "lost": 0, "looks": 20, "error": 4.8, "quiet": 2.4}
        alt = dict(row, mode="capability", donor="rim", assigned=400)
        def compare(rows):
            return ai.direct(request("Fill the stage", "Tour choices v1\n" + json.dumps(rows)))
        complete.return_value = {"commands": ["option 2"]}
        self.assertEqual(compare([row, alt]), complete.return_value)
        self.assertIn("option 2", complete.call_args.args[0]["messages"][0]["content"])
        for cmd in ("option 1", "option 3", "option 0", "clone 1 to 2", "option 1\noption 2"):
            complete.return_value = {"commands": [cmd]}
            with self.assertRaises(ai.ModelError):
                compare([row, alt])
        complete.return_value = {"commands": ["option 1"]}
        want = request("Keep all my moving heads and use the full stage",
                       "Tour choices v1\n" + json.dumps([dict(row, motion=88), alt]))
        self.assertEqual(ai.direct(want), complete.return_value)
        complete.return_value = {"commands": ["option 2"]}
        with self.assertRaises(ai.ModelError):
            ai.direct(want)
        complete.reset_mock()
        for bad in ([row], [row] * 9, [row, dict(alt, error=float("nan"))],
                    [row, dict(alt, extra="pin")], [row, dict(alt, donor="fake")],
                    [row, dict(alt, lost=22)], [row, dict(alt, looks=30)],
                    [row, dict(alt, motion=True)], [row, dict(alt, mode="all")]):
            with self.assertRaises(ValueError):
                compare(bad)
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_touring_rules_use_exact_order_and_resolve_display_names(self, complete):
        for brief, lines in [
            ("Clone fixture 1 to fixtures 5 through 8", ["clone 1 to 5-8"]),
            ("Map overhead to side towers", ["map truss to wings"]),
            ("Fill center stage from backline", ["fill center from rim"]),
            ("Fill all from truss", ["fill all from truss"]),
            ("Fill all unassigned fixtures using overhead", ["fill all from truss"]),
            ("Please fill the remaining side towers from the backline", ["fill wings from rim"]),
            ("Clone fixture 1 to fixtures 5 through 8 and fill center stage from backline",
             ["clone 1 to 5-8", "fill center from rim"]),
            ("Map overhead to side towers then fill all from footlights",
             ["map truss to wings", "fill all from floor"]),
            ("Spread the rig across all matching fixtures", ["match spread"]),
            ("Use spatial matching, then clone fixtures 2 through 4 to fixtures 8 through 10",
             ["match spatial", "clone 2-4 to 8-10"]),
            ("Map footlights to none then skip fixtures 7 to 9", ["map floor to none", "skip 7-9"]),
            ("Release fixtures 1 through 3", ["release 1-3"]),
            ("Reset the mapping for floor", ["map floor to reset"]),
            ("Match fixtures by capability", ["match capability"]),
            ("Match by fixture type", ["match capability"]),
            ("Clear all overrides and match by name", ["clear overrides", "match identity"]),
            ("Map truss to wings, clone 3 to 7-9 and skip 1-2", ["map truss to wings", "clone 3 to 7-9", "skip 1-2"]),
            ("Clone fixtures 3,1 to 8,7 then release 3 then clone 4 to 8", ["clone 3,1 to 8,7", "release 3", "clone 4 to 8"]),
            ("Pin source fixture #48 onto destination fixture #400", ["clone 48 to 400"]),
            ("Map backline to center stage and unpin fixtures 8 and 9", ["map rim to center", "release 8,9"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": lines}
                self.assertEqual(ai.direct(request(brief, self.context)), {"commands": lines})
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["minItems"], len(lines))
                self.assertEqual(schema["maxItems"], len(lines))
                for line in lines:
                    self.assertTrue(re.fullmatch(schema["items"]["pattern"], line))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "fixtures all patch auto"))

    @patch.object(ai, "_complete")
    def test_rejects_out_of_rig_assignments_conflicts_and_unrelated_commands(self, complete):
        for brief in [
            "Clone fixture 1 to fixture 401", "clone 49 to 1", "clone 1-3 to 6-7", "clone 1 to 3,3",
            "clone 2,2 to 3,5", "clone 0 to 2", "clone 3-1 to 6-8", "skip fixtures 4,",
            "Map side towers to footlights", "Map center stage to overhead", "Map unknown to wings",
            "Fill truss from center", "Fill center from side towers", "Fill all from all",
            "Fill center from none", "Fill from backline", "Fill unknown fixtures from overhead",
            "Fill all from truss and send output", "Fill center from backline; skip 1",
            "Clone destination fixture 3 to source fixture 1", "Map 2 to missing", "clear all",
            "Clone 1 to 4 then clone 2 to 4", "clone 1 to 2 then skip 1", "map truss to wings then map truss to center",
            "Clone 3,1 to 8,7 then release 3 then clone 4 to 7", "Match spatial and match spread",
            "Send a DMX packet", "clone 2 to 8 and trigger cue 1", "Start a new show", "Set master to 100%",
            "patch fixtures 1-2 auto", "Clone 1 to 2; skip 3", "release executor 1", "clone 1 to 2 and enable output",
            "clear overrides\n" * 25,
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.context))
        for bad in [None, {}, {**self.summary, "source": True}, {**self.summary, "destination": 8193},
                    {**self.summary, "mode": "patch"}, {**self.summary, "sourceGroups": ["truss", "truss"]},
                    {**self.summary, "destinationGroups": ["bogus"]}, {**self.summary, "pins": {"id": []}}]:
            with self.subTest(summary=bad), self.assertRaises(ValueError):
                ai.direct(request("match identity", "Tour v1\n" + json.dumps(bad)))
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_tour_fill_cannot_be_widened_reversed_or_run_before_explicit_assignments(self, complete):
        brief = "Clone fixture 1 to fixtures 5 through 8 then fill center stage from backline"
        clone = "clone 1 to 5-8"
        for draft in [["fill center from rim", clone], [clone, "fill all from rim"],
                      [clone, "fill rim from center"], [clone, "fill center from truss"],
                      [clone, "map rim to center"], [clone, "fill center from rim\nclear overrides"]]:
            complete.return_value = {"commands": draft}
            with self.subTest(draft=draft), self.assertRaises(ai.ModelError):
                ai.direct(request(brief, self.context))

    @patch.object(ai, "_complete")
    def test_touring_model_cannot_reorder_or_retarget_operations(self, complete):
        brief = "Map overhead to side towers then clone 1 to 3-6"
        group, clone = "map truss to wings", "clone 1 to 3-6"
        for draft in [[clone, group], [group], [group, clone, clone], [group, group],
                      [group, "clone 2 to 3-6"], [group, "clone 1 to 3-7"], ["map truss to none", clone],
                      [group, "clear overrides"], [group, clone + "\nrelease 1"], [group, "output on"]]:
            complete.return_value = {"commands": draft}
            with self.subTest(draft=draft), self.assertRaises(ai.ModelError):
                ai.direct(request(brief, self.context))


class SetListPlanTests(unittest.TestCase):
    context = 'Setlist v1\n' + json.dumps({
        "count": 3, "names": ["Overture", "Long night", "Closing song"], "palettes": ["Arctic", "Ice Blue"]
    })

    @patch.object(ai, "_complete")
    def test_same_stack_grammar_inside_resolved_song_scopes(self, complete):
        for brief, line in [
            ("Set the drops in every song to trigger on a kick at 65%", "song all cue drop trigger hit kick 65%"),
            ("Set cue 3 in song 2 to follow the previous fade by .5 seconds", "song 2 cue 3 trigger follow 0.5"),
            ('Set cue 2 in song "Long night" to trigger after 8 beats', 'song "Long night" cue 2 trigger beats 8'),
            ("For songs 1 to 3, set cue 4 to manual GO", "song 1-3 cue 4 trigger go"),
            ("song 2 cue 2-4 trigger time 3.5", "song 2 cue 2-4 trigger time 3.5"),
            ("Use a follow of 0.85 seconds for cues 2 through 5 in every song", "song all cue 2-5 trigger follow 0.85"),
            ("Wait for the next kick at 60% before cue 5 in song 2", "song 2 cue 5 trigger hit kick 60%"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [line]}
                self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)
                complete.return_value = {"commands": ["song all end next"]}
                with self.assertRaises(ai.ModelError):
                    ai.direct(request(brief, self.context))
        complete.reset_mock()
        for brief in ["Trigger cue 1 in song 2", "song 2 cue current trigger time 3", "song all cue 3 go",
                      "Set cue 2 in every song to trigger on a kick at 105%"]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.context))
        complete.assert_not_called()

    @patch.object(ai, "_complete")
    def test_order_metadata_and_lighting_commands(self, complete):
        for brief, line in [
            ("Move the last song to the start.", "song last move first"),
            ("Move song 3 to position 1", "song 3 move 1"),
            ('Move song "Long night" to the top', 'song "Long night" move first'),
            ("Swap songs 1 and 3", "song 1 swap 3"),
            ("Duplicate song 2 as Encore", "song 2 duplicate as Encore"),
            ("Skip the second song", "song 2 skip"),
            ("Skip songs 1 and 3", "song 1,3 skip"),
            ("Restore song 2", "song 2 restore"),
            ("Set all songs to hold at the end", "song all end hold"),
            ("Automatically advance songs 1 through 2", "song 1-2 end next"),
            ("Rename the set list to Festival", "setlist name Festival"),
            ("Rename song 2 to Bridge", "song 2 name Bridge"),
            ("Add a note to song 1 Fade house", "song 1 notes Fade house"),
            ("Clear notes for song 2", "song 2 clear notes"),
            ("Set every song to 122.5 BPM", "song all bpm 122.5"),
            ("Set cue 1 layer lead to teal and amber across every song", "song all cue 1 layer lead teal and amber"),
            ("Make the first cue of every song 3200K", "song all cue 1 layer lead 3200K"),
            ("Make the drop cues in songs 1-3 blue at half speed", "song 1-3 cue drop layer lead blue, half speed"),
            ("Set cue 3 fade to 0.5 in song 2", "song 2 cue 3 fade 0.5"),
            ("Give cue 1 of song 2 a dreamy mood", "song 2 cue 1 layer lead ice and violet"),
            ("Set the Arctic palette to teal and amber in every song", 'song all palette "Arctic" color teal and amber'),
            ('Give palette "Ice Blue" in songs 1-2 a sunset mood', 'song 1-2 palette "Ice Blue" color amber and rose'),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [line]}
                self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], json.dumps(line)[1:-1]))

    @patch.object(ai, "_complete")
    def test_compose_cue_layers_for_song_sections(self, complete):
        for brief, line in [
            ("Give the drops in every song violet and gold, opening fan, kick",
             "song all cue drop layer lead violet and gold, opening fan, kick"),
            ("Use a rainbow and a tilt wave for the climax of every song",
             "song all cue finale layer lead rainbow, tilt wave"),
            ("Make the breakdown in every song dreamy, half speed",
             "song all cue breakdown layer lead violet and ice, half speed"),
            ("Put teal, triadic, pulse on the first cue of song 3", "song 3 cue 1 layer lead teal, triadic, pulse"),
            ("Use #112233, split complementary, gobo dots on the suspension in songs 1-2",
             "song 1-2 cue suspense layer lead #112233, split complementary, gobo dots"),
            ("On song 2 give the wings layers in the builds a pixel chase and half brightness",
             "song 2 cue build layer wings pixel chase, half brightness"),
            ("In every song make the outro hold still, blue, audio off",
             "song all cue outro layer lead blue, hold still, audio off"),
            ("Put a wash on the finales in song 3", "song 3 cue finale layer lead wash"),
            ("Make the climaxes of every song level 60%, zoom 12.5, gobo bars, amount 35%, hi hat",
             "song all cue finale layer lead level 60%, zoom 12.5, gobo bars, amount 35%, hi hat"),
            ('Put teal on cue 1 layer 2 of song "Build 7 and then Gold"',
             'song "Build 7 and then Gold" cue 1 layer 2 teal'),
            ('Use opening fan on the breakdowns in song "Cue 2 Layer 3 Violet and Pulse"',
             'song "Cue 2 Layer 3 Violet and Pulse" cue breakdown layer lead opening fan'),
            ("Put song 2 first", "song 2 move first"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"commands": [line]}
                self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
                self.assertEqual(schema["maxItems"], 1)
                self.assertTrue(re.fullmatch(schema["items"]["pattern"], json.dumps(line)[1:-1]))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "song 3 move first"))
                self.assertFalse(re.fullmatch(schema["items"]["pattern"], "song all cue all layer all remove"))

    @patch.object(ai, "_complete")
    def test_creative_changes_cannot_retarget_songs_or_add_extra_operations(self, complete):
        for brief in [
            "Put teal on the drops and finales in song 3",
            "Put a rainbow and a tilt wave on song 3",
            "Skip song 3 with teal on the drop",
            "Put red and teal, triadic on the drops in every song",
            "Use pulse on the drops and trigger playback in every song",
            'Make the first cue in song 3 layer "Wash" blue',
            'Give song "Unclosed a rainbow on the drops',
            'Give song "Drop violet" a pulse',
            "Make the Arctic palette pulse for song 1",
            "Set the drops in every song to teal; song all skip",
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.context))
        complete.assert_not_called()
        brief = "Make the breakdown in every song dreamy, half speed"
        for wrong in ["song all cue all layer lead blue, half speed", "song all cue breakdown layer 1 red, half speed",
                      "song all cue breakdown layer lead white and black, half speed",
                      "song all cue breakdown layer lead red and green, half speed",
                      "song all cue breakdown layer lead red", "song all cue breakdown layer lead ice, double speed",
                      "song all cue breakdown layer lead ice, half speed, pulse", "song all skip", "song 1 move 2"]:
            with self.subTest(line=wrong), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [wrong]}
                ai.direct(request(brief, self.context))

    @patch.object(ai, "HTTPConnection")
    def test_quoted_names_are_constrained_on_wire_and_validated_after_decoding(self, connect):
        context = 'Setlist v1\n' + json.dumps({
            "count": 3, "names": ["Copper sky", "Interlude", "Glacial bloom"], "palettes": ["Electric horizon"]
        })
        conn = connect.return_value
        for brief, line in [
            ("Set the Electric horizon palette to teal and amber in every song",
             'song all palette "Electric horizon" color teal and amber'),
            ('Skip song "Interlude"', 'song "Interlude" skip'),
            ('Set palette "Electric horizon" to 3200K in song "Copper sky"',
             'song "Copper sky" palette "Electric horizon" color 3200K'),
            (r'Skip song "Day\Night (2.0)"', r'song "Day\Night (2.0)" skip'),
        ]:
            with self.subTest(brief=brief):
                def reply(command):
                    packet = {"choices": [{"message": {"content": json.dumps({"commands": [command]})}}]}
                    conn.getresponse.return_value = SimpleNamespace(status=200, read=lambda n: json.dumps(packet).encode())
                reply(line)
                self.assertEqual(ai.direct(request(brief, context)), {"commands": [line]})
                sent = json.loads(conn.request.call_args.args[2])
                pattern = sent["response_format"]["json_schema"]["schema"]["properties"]["commands"]["items"]["pattern"]
                wire = json.dumps(line)[1:-1]
                self.assertTrue(re.fullmatch(pattern, wire))
                self.assertFalse(re.fullmatch(pattern, line))
                for bad in (wire, line.replace('"', ''), line.replace('"', '"edited ', 1)):
                    reply(bad)
                    with self.assertRaises(ai.ModelError):
                        ai.direct(request(brief, context))

    @patch.object(ai, "_complete")
    def test_batch_order_and_scope_must_match_the_request(self, complete):
        brief = "Move song 3 to position 1 then skip song 2"
        lines = ["song 3 move 1", "song 2 skip"]
        complete.return_value = {"commands": lines}
        self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)
        for draft in [lines[::-1], lines[:1], [lines[0], lines[0]], [lines[0], 'song all skip'], lines + ['play']]:
            with self.subTest(draft=draft), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": draft}
                ai.direct(request(brief, self.context))

    @patch.object(ai, "_complete")
    def test_quoted_targets_follow_reordered_and_renamed_songs(self, complete):
        brief = 'Move song 3 to position 1 then skip song "Long night"'
        commands = ["song 3 move 1", 'song "Long night" skip']
        complete.return_value = {"commands": commands}
        self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)
        complete.return_value = {"commands": ["song 3 move 1", "song 2 skip"]}
        with self.assertRaises(ai.ModelError):
            ai.direct(request(brief, self.context))
        brief = 'Rename song 1 to Opener 2026 then skip song "Opener 2026"'
        complete.return_value = {"commands": ["song 1 name Opener 2026", 'song "Opener 2026" skip']}
        self.assertEqual(ai.direct(request(brief, self.context)), complete.return_value)

    @patch.object(ai, "_complete")
    def test_no_show_or_hardware_fallback_from_set_list_intent(self, complete):
        for brief in ("Start song 1", "Play song 2", "Trigger cue 1 for song 1", "Send DMX on song 2",
                      "Remove song 2", "Change song 2 patch", "Do not skip song 1", "Skip song 0", "Skip song 129",
                      "Set layer 0 of cue 1 in song 1 to teal", "Set song 1 to 300 BPM", "Skip song 2; master 100%"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, self.context))
        for invalid in ("{}", "[]", "!", '{"count":1,"names":[],"palettes":[],"draft":["master 100%"]}'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                ai.direct(request("Skip song 1", "Setlist v1\n" + invalid))
        complete.assert_not_called()
        for line in ["song all skip", "song 1 skip\nsong 2 skip", "song 1 end next", "executor 1 go", "master 100%"]:
            with self.subTest(line=line), self.assertRaises(ai.ModelError):
                complete.return_value = {"commands": [line]}
                ai.direct(request("Skip song 1", self.context))
