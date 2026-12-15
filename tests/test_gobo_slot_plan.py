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

    def test_raw_or_out_of_catalog_values_do_not_reach_the_model(self):
        complete = Mock()
        for field in ["fixedgobo 14", "indexedgobo 8", "indexedgobo 3.3", "fixedgobo 01", "fixedgobo 0%"]:
            with self.assertRaises(ValueError):
                ai.direct({"task": "plan", "context": "Studio", "brief": f"cue 2 fixture 1 {field} track"},
                          complete=complete)
        complete.assert_not_called()
