"""AI fixture commands retain the explicit wheel, fixture, position and scope."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


class GoboSlotPlanTests(unittest.TestCase):
    def test_position_is_bound_to_explicit_request(self):
        context = "All numbers start at 1. Current cue 1 layer 1, selected fixture 1."
        for brief, command in [
            ("cue 2 fixture 1 fixedgobo 1 track", "cue 2 fixture 1 fixedgobo 1 track"),
            ("Track fixture 1 fixed gobo slot 10 from cue 1", "cue 1 fixture 1 fixedgobo 10 track"),
            ("Cue 2 only, set fixture 1 indexed gobo to slot 0", "cue 2 fixture 1 indexedgobo 0 only"),
            ("executor 1 step 2 fixture 2 indexedgobo 7 track", "executor 1 step 2 fixture 2 indexedgobo 7 track"),
        ]:
            data = {"task": "plan", "context": context, "brief": brief}
            complete = Mock(return_value={"commands": [command]})
            self.assertEqual(ai.direct(data, complete=complete), complete.return_value)
            complete.return_value = {"commands": [command.replace("gobo ", "gobo 2")]}
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=complete)

    def test_motor_direction_and_end_are_bound_to_the_request(self):
        for brief, command in [
            ("Track fixture 1 blade 3 B to 37.5% from cue 2", "cue 2 fixture 1 blade3b 37.5% track"),
            ("Cue 3 only, set fixture 1 module turn to -25%", "cue 3 fixture 1 moduleturn -25% only"),
            ("Track fixture 1 indexed gobo slot 2 reverse at 30% from cue 2",
             "cue 2 fixture 1 indexedgobo 2@reverse30 track"),
            ("executor 1 step 2 fixture 1 blade1a release", "executor 1 step 2 fixture 1 blade1a release"),
            ("cue 2 fixture 1 indexedgobo 2@index0 only", "cue 2 fixture 1 indexedgobo 2@index0 only"),
        ]:
            data = {"task": "plan", "context": "Studio", "brief": brief}
            complete = Mock(return_value={"commands": [command]})
            self.assertEqual(ai.direct(data, complete=complete), complete.return_value)
            complete.return_value = {"commands": [command.replace("fixture 1", "fixture 2")]}
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=complete)

    def test_stepped_motion_preserves_selector_bank_and_direction(self):
        for brief, command in [
            ("Track fixture 97 second gobo slot 3 step reverse at 38% from cue 3",
             "cue 3 fixture 97 secondgobo 3@stepreverse38 track"),
            ("cue 3 fixture 97 prism1 1@stepforward100 only", "cue 3 fixture 97 prism1 1@stepforward100 only"),
        ]:
            data = {"task": "plan", "context": "Studio", "brief": brief}
            complete = Mock(return_value={"commands": [command]})
            self.assertEqual(ai.direct(data, complete=complete), complete.return_value)
            complete.return_value = {"commands": [command.replace("@step", "@")]}
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=complete)

    def test_raw_or_out_of_catalog_values_do_not_reach_the_model(self):
        complete = Mock()
        for field in ["fixedgobo 14", "indexedgobo 8", "indexedgobo 3.3", "fixedgobo 01", "fixedgobo 0%",
                      "blade1b -1%", "blade1b 101%", "blade5a 20%", "blade1a 30", "moduleturn -101%",
                      "indexedgobo 0@forward20", "indexedgobo 3@reverse0", "indexedgobo 2@index101",
                      "fixedgobo 1@reverse40", "prism1 1@stepreverse0", "secondgobo 4@stepforward10",
                      "indexedgobo 1@stepindex50", "fixedgobo 1@stepforward20"]:
            with self.assertRaises(ValueError):
                ai.direct({"task": "plan", "context": "Studio", "brief": f"cue 2 fixture 1 {field} track"},
                          complete=complete)
        complete.assert_not_called()
