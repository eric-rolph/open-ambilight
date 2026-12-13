"""Exercise Song arc translation and model-response validation without a model or hardware."""

import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from arc_plan import PALETTES, SHAPES

SHOW = "Current cue 2 layer 1. Show 126 BPM, 40 cues."
SET = "Setlist v1\n" + json.dumps({"count": 3, "names": ["One", "Glow", "Orbit"], "palettes": []})
DROP = "Set the song arc on the drops in all songs to glacier with a strike, 96% light, 85% motion, 72% width"
DROP_COMMAND = "song all cue drop arc glacier strike level 96 motion 85 width 72"


def request(brief, context):
    return {"task": "plan", "brief": brief, "context": context}


class ArcCommandsTests(unittest.TestCase):
    def setUp(self):
        mock = patch.object(ai, "_complete")
        self.complete = mock.start()
        self.addCleanup(mock.stop)

    def expect(self, brief, *commands, context=SHOW):
        self.complete.return_value = {"commands": list(commands)}
        self.assertEqual(ai.direct(request(brief, context)), self.complete.return_value)
        schema = self.complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]["commands"]
        self.assertEqual(schema["minItems"], len(commands))
        self.assertEqual(schema["maxItems"], len(commands))
        pattern = schema["items"]["pattern"]
        for command in commands:
            self.assertIsNotNone(re.fullmatch(pattern, json.dumps(command)[1:-1]))
        self.assertIsNone(re.fullmatch(pattern, "cue all trigger go"))
        return pattern

    def test_show_targets_and_ownership(self):
        for brief, command in [
            ("Lock the arc on cue 15", "cue 15 arc lock"),
            ("Unlock the song arc on cues 3 through 6", "cue 3-6 arc unlock"),
            ("Let the lead layer follow the song arc on the drops", "cue drop layer lead follow arc"),
            ("Protect the lead color on cue 9", "cue 9 layer lead keep color"),
            ("Preserve the wings layer colours for all builds", "cue build layer wings keep color"),
            ("Let layers 2 to 4 follow the arc on the second drop", "cue second-drop layer 2-4 follow arc"),
            ("Use a rainbow arc on the final drop", "cue last-drop arc rainbow"),
            ("Reset the arc on each finale", "cue finale arc reset"),
            ("Set the current cue arc to prism, motion 0 and 100% light", "cue current arc prism level 100 motion 0"),
            ("Set arc width to 89 percent", "cue current arc width 89"),
            ("Make all layers follow the song arc across all cues", "cue all layer all follow arc"),
            ("Set executor 3 step 2 arc to echo at 12% width", "executor 3 step 2 arc echo width 12"),
            ("Protect layer 1 color on all steps of playback 4", "executor 4 step all layer 1 keep color"),
            ('Cue "Final drop (A+B)" layer "Lead" follow arc', 'cue "Final drop (A+B)" layer "Lead" follow arc'),
        ]:
            with self.subTest(brief=brief):
                self.expect(brief, command)

    def test_every_palette_and_shape_is_a_single_control(self):
        for name in PALETTES + SHAPES:
            with self.subTest(name=name):
                self.expect("Set the arc on the first drop to " + name, "cue first-drop arc " + name)

    def test_set_list_exact_edits_and_order(self):
        self.expect(DROP, DROP_COMMAND, context=SET)
        self.expect(
            "Lock the arc on the drops of song 2\nLet the lead color follow the arc on the last drop of songs 1-3",
            "song 2 cue drop arc lock",
            "song 1-3 cue last-drop layer lead follow arc",
            context=SET,
        )
        self.expect(
            'Protect layer "Floor + Rim" color on cue "Drop (X)" of song "Glow"',
            'song "Glow" cue "Drop (X)" layer "Floor + Rim" keep color',
            context=SET,
        )
        self.expect("Reset the arc of all cues in the first song", "song first cue all arc reset", context=SET)
        self.expect(
            'Lock the arc on cue "Every song drop" of song "Fire"',
            'song "Fire" cue "Every song drop" arc lock',
            context=SET,
        )

    def test_artist_leaves_a_palette_choice_to_the_model(self):
        self.expect("Make the arc on drops warm", "cue drop arc rose")
        self.assertIn(SHOW, self.complete.call_args.args[0]["messages"][-1]["content"])
        pattern = self.expect(
            "Make the intro arc dreamy with a swell\nSet a warm arc for the first drop, 90% light",
            "cue intro arc moon swell",
            "cue first-drop arc gold level 90",
        )
        self.assertIsNotNone(re.fullmatch(pattern, "cue intro arc orchid swell"))
        self.assertIsNone(re.fullmatch(pattern, "cue intro arc ember swell"))
        self.assertIsNone(re.fullmatch(pattern, "cue first-drop arc rose level 80"))

    def test_revision_preserves_unchanged_fields_and_quoted_target(self):
        self.expect(
            "Change the drop motion to 70% instead",
            "cue drop arc glacier motion 70 width 88",
            context=SHOW + "\nPrevious draft:\ncue drop arc glacier motion 42 width 88",
        )
        context = SHOW + '\nPrevious draft:\ncue "Climax (A+B)" arc rainbow echo level 70 motion 18 width 20'
        self.expect(
            "Change the width to 45% instead",
            'cue "Climax (A+B)" arc rainbow echo level 70 motion 18 width 45',
            context=context,
        )
        self.expect(
            "Use glacier instead", 'cue "Climax (A+B)" arc glacier echo level 70 motion 18 width 20', context=context
        )
        self.complete.reset_mock()
        with self.assertRaises(ValueError):
            ai.direct(request("Set the arc on all cues to 10% width", context))
        self.complete.assert_not_called()

    def test_ambiguous_and_invalid_edits_do_not_reach_the_model(self):
        invalid = [
            "Unlock the arc on cue 0",
            "Lock the arc on cue 513",
            "Set the arc of cues 4-3 to glacier",
            "Protect layer 25 color on cue 1",
            "Make the arc warm and cool on the drops",
            "Lock the arc on cue 3 and cue 5",
            "Protect the lead color on all cues except cue 9",
            "Let the lead layer follow the arc on the third drop",
            "Lock the arc on cue 3 layer 1",
            "Cue 2 arc width -20",
            "Cue 3 arc motion 101%",
            "Cue 4 arc light 12.2%",
            "Cue 9 arc width 72 and 23% spread",
            "Lock the arc on cue 9 and delete cue 2",
            "Executor 65 step 1 arc lock",
            "Executor 2 step 33 arc reset",
            "Executor 3 arc rise",
            "Cue 3 arc reset level",
            "Do not lock the arc on cue 5",
            "Release the color of layer 3 and layer 4",
            "Cue 1 arc cool\nCue 2 trigger go",
            "Lock the arc on the intro and the drops",
        ]
        for brief in invalid:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, SHOW))
        for brief in [
            "Set the arc of all songs to warm",
            "Set the arc on the current cue in every song to warm",
            "Let the selected layer follow the arc on drops of song 2",
            "Protect the lead color on cue 2",
            "Set the arc for song 1 and song 2 on the drops and finales to rise",
            'Lock the arc on cue "Every song drop"',
        ]:
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief, SET))
        self.complete.assert_not_called()

    def test_model_cannot_drop_controls_change_scope_or_reorder(self):
        for brief, context, commands in [
            (DROP, SET, [DROP_COMMAND.replace("all", "1")]),
            (DROP, SET, [DROP_COMMAND.replace(" width 72", "")]),
            (DROP, SET, [DROP_COMMAND.replace("drop", "all")]),
            ("Lock the arc on cue 15", SHOW, ["cue all arc lock"]),
            ("Protect the lead color on cue 9", SHOW, ["cue 9 layer all keep color"]),
            ("Protect the lead color on cue 9", SHOW, ["cue 9 layer lead follow arc"]),
            ("Let the lead layer follow the arc on drops", SHOW, ["cue drop trigger follow 0"]),
            ("Cue 3 arc unlock\nCue 3 arc glacier", SHOW, ["cue 3 arc glacier", "cue 3 arc unlock"]),
            ("Cue 3 arc unlock\nCue 3 arc glacier", SHOW, ["cue 3 arc unlock"]),
            ('Lock the arc on cue "X.*"', SHOW, ['cue "XYZ" arc lock']),
        ]:
            with self.subTest(brief=brief, commands=commands), self.assertRaises(ai.ModelError):
                self.complete.return_value = {"commands": commands}
                ai.direct(request(brief, context))


if __name__ == "__main__":
    unittest.main()
