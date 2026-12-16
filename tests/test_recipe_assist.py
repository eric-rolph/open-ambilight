"""Offline scope tests for constrained model proposals."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def proposal(brief):
    return ai.direct({"task": "plan", "context": "Current cue 1, 8 fixtures.", "brief": brief})


@patch.object(ai, "_complete")
class RecipePlanTests(unittest.TestCase):
    def test_scope_and_creativity(self, model):
        command = "cue 1 recipe fixtures 1-8 level 10,80,50 bpm 120 axis x wings 2 phase 270"
        brief = "On cue 1, design a bold level loop for fixtures 1-8 at 120 bpm across x with 2 wings and 270 degrees phase."
        model.return_value = {"commands": [command]}
        self.assertEqual(proposal(brief), model.return_value)
        self.assertEqual(proposal(command), model.return_value)
        for changed in ("fixtures 1 remove", command.replace("1-8", "all"), command.replace("cue 1", "cue 2"),
                        command.replace("wings 2", "wings 1"), command.replace("270", "20"),
                        command.replace("10,80,50", "10,70,160")):
            model.return_value = {"commands": [changed]}
            with self.assertRaises(ai.ModelError):
                proposal(brief)
        model.return_value = {"commands": [command.replace("10,80,50", "90,10")]}
        with self.assertRaises(ai.ModelError):
            proposal(command)

    def test_color_cells_and_blocked_mixed_requests(self, model):
        command = "cue current recipe fixtures 1.2-1.5 color #ffeebb,#4400ef bpm 90 axis z wings 1 phase -90"
        model.return_value = {"commands": [command]}
        self.assertEqual(proposal(command.replace("#ffeebb,#4400ef","auto")), model.return_value)
        model.reset_mock()
        for bad in [command+"\nfixtures 1 remove",command.replace("bpm 90","bpm 401")]:
            with self.assertRaises(ValueError):
                proposal(bad)
        model.assert_not_called()
