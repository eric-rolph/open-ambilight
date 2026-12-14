"""Validate lyric selection limits and model output before returning a draft."""

import json
import unittest
from unittest.mock import patch

from scripts import ai_director as ai
from scripts.lyric_plan import PREFIX

ACCENT = {"shape": "hit", "level": 0.6, "duration": 1, "color": "#ffeeaa", "target": "center"}
LINE = {"text": "Glass", "time": 0, "accent": ACCENT}


def request(**changes):
    summary = {"bpm": 120, "lines": [LINE, {"text": "Cold", "time": None, "accent": None}], **changes}
    return {"task": "plan", "brief": "Answer in a cooler shade", "context": PREFIX + json.dumps(summary)}


@patch.object(ai, "_complete")
class LyricPlanTests(unittest.TestCase):
    def test_selection_and_brief_are_data_and_unapplied_commands_are_returned(self, complete):
        reply = {"commands": ["line 1 weaker", "line 2 #12acff echo 1.5s 90% wings"]}
        complete.return_value = reply
        self.assertEqual(ai.direct(request()), reply)
        query = complete.call_args.args[0]
        self.assertEqual(query["response_format"]["json_schema"]["name"], "lyric_accents")
        payload = json.loads(query["messages"][1]["content"])
        self.assertEqual(payload["brief"], request()["brief"])
        self.assertEqual(payload["selection"]["lines"][0], {"line": 1, **LINE})
        self.assertEqual(len(payload["selection"]["lines"]), 2)

    def test_new_accents_require_the_full_look_and_allow_studio_color_names(self, complete):
        selection = request(lines=[{**LINE, "accent": None}])
        complete.return_value = {"commands": ["line 1 pink sweep 1.2s 90% all"]}
        self.assertEqual(ai.direct(selection), complete.return_value)
        complete.return_value = {"commands": ["line 1 sweep"]}
        with self.assertRaises(ai.ModelError):
            ai.direct(selection)

    def test_rejects_out_of_scope_or_invalid_fields_before_inference(self, complete):
        for summary in ({"bpm": True}, {"bpm": 39}, {"lyrics": []}, {"lines": []},
                        {"lines": [LINE] * 13}, {"lines": [None]}, {"lines": [{**LINE, "text": "y\nx"}]},
                        {"lines": [{**LINE, "time": -1}]}, {"lines": [{**LINE, "time": float("nan")}]},
                        {"lines": [{**LINE, "accent": {**ACCENT, "duration": 42}}]},
                        {"lines": [{**LINE, "accent": {**ACCENT, "target": "output"}}]}):
            with self.assertRaises(ValueError):
                ai.direct(request(**summary))
        complete.assert_not_called()

    def test_no_compound_edits_duplicate_lines_or_leakage_into_the_show_editor(self, complete):
        for reply in ({"commands": []}, {"commands": ["line 1 weaker"], "apply": True},
                      {"commands": ["line 2 echo", "line 2 hit"]}, {"commands": ["line 3 #12acff"]},
                      {"commands": ["line 1 102%"]}, {"commands": ["line 1 12.1s"]},
                      {"commands": ["line 1 gold\ncue 1 clear"]}, {"commands": ["line 1 fx clear"]},
                      {"commands": [None]}, None):
            complete.return_value = reply
            with self.assertRaises(ai.ModelError):
                ai.direct(request())
