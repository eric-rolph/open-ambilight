"""A lighting position proposal may only select one local, measured layout."""

import json
import unittest
from unittest.mock import patch

from scripts import ai_director as ai


def request(**fields):
    summary = {
        "width": 10,
        "count": 8,
        "layouts": [{"inset": 0.4, "drop": 0.2}, {"inset": 3, "drop": 0.5}],
        **fields,
    }
    return {
        "task": "plan",
        "brief": "a tight vocal group",
        "context": "Hanging v1\n" + json.dumps(summary),
    }


@patch.object(ai, "_complete")
class HangingPlanTests(unittest.TestCase):
    def test_labels_the_measured_span_and_drop_and_limits_the_response(self, complete):
        complete.return_value = {"layout": "cluster-middle"}
        self.assertEqual(ai.direct(request()), {"layout": 2})
        payload = complete.call_args.args[0]
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"]["layout"]["enum"], ["wide-high", "cluster-middle"])
        self.assertFalse(schema["additionalProperties"])
        self.assertIn("wide-high, cluster-middle", payload["messages"][0]["content"])
        self.assertEqual(payload["messages"][1]["content"], "a tight vocal group")

    def test_rejects_out_of_scope_or_ambiguous_proposals(self, complete):
        for value in (True, None, -1, 0, 1.5, 3, "1"):
            complete.return_value = {"layout": value}
            with self.assertRaises(ai.ModelError):
                ai.direct(request())
        complete.return_value = {"layout": "wide-high", "commands": ["set clear"]}
        with self.assertRaises(ai.ModelError):
            ai.direct(request())

    def test_bad_geometry_or_unrequested_identifiers_never_reach_a_provider(self, complete):
        for fields in (
            {"width": float("nan")},
            {"count": True},
            {"addresses": ["private"]},
            {"layouts": []},
            {"layouts": [{"inset": 6, "drop": 0.5}]},
            {"layouts": [{"inset": 1, "drop": -1}]},
            {"layouts": [{"inset": 1, "drop": 1, "id": "private"}]},
            {"layouts": [{"inset": 1, "drop": 1}] * 10},
        ):
            with self.assertRaises(ValueError):
                ai.direct(request(**fields))
        complete.assert_not_called()
