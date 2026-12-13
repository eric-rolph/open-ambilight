"""Constrained reference direction through the shared provider dispatch."""

import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def request(brief="", count=2):
    return {
        "task": "reference",
        "genre": "concert",
        "brief": brief,
        "frames": [
            {
                "time": n * 2.5,
                "cut": False,
                "color": "#ffee66",
                "level": 34,
                "peak": 85,
                "area": 50,
                "x": 60,
                "y": 66,
                "spread": 70,
                "confidence": 88,
                "angle": -35,
                "center": -15,
                "current": {
                    "style": "fan",
                    "gain": 1,
                    "zoom": 20,
                    "travel": 0.65,
                    "fade": 0.8,
                },
            }
            for n in range(count)
        ],
    }


@patch.object(ai, "_complete")
class TestReferencePlan(unittest.TestCase):
    def test_specific_frame_and_peak_stay_scoped(self, complete):
        data = request("Set frame 1 zoom 8. Make the brightest frame a wide canopy.", 3)
        data["frames"][1]["level"] = 60
        keep = "same same same same same"
        complete.return_value = {
            "f1": "same same set same same",
            "f2": "canopy same wide same same",
            "f3": keep,
        }
        out = ai.direct(data)["designs"]
        self.assertEqual([d["style"] for d in out], ["fan", "canopy", "fan"])
        self.assertEqual([d["zoom"] for d in out], [8, 27, 20])
        complete.return_value["f3"] = "cross same same same same"
        with self.assertRaises(ai.ModelError):
            ai.direct(data)
        with self.assertRaises(ValueError):
            ai.direct(request("frame 20 should be a canopy"))

    def test_provider_selects_edits_using_only_validated_measurements(self, complete):
        data = request("A tighter cross, then a quiet special.")
        complete.return_value = {
            "f2": "special dim narrow slow still",
            "f1": "cross same narrow fast more",
        }
        output = ai.direct(data, override="test-provider")["designs"]
        self.assertEqual([v["n"] for v in output], [1, 2])
        self.assertEqual([v["style"] for v in output], ["cross", "special"])
        self.assertEqual(output[0]["zoom"], 14)
        self.assertEqual(output[1]["travel"], 0)
        self.assertIn("-35°", output[0]["reason"])
        payload = complete.call_args.args[0]
        self.assertEqual(payload["model"], "test-provider")
        self.assertEqual(
            json.loads(payload["messages"][1]["content"])["frames"]["f1"]["area"], 50
        )
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["f1", "f2"])
        for k, text in complete.return_value.items():
            self.assertTrue(re.fullmatch(schema["properties"][k]["pattern"], text))

    def test_explicit_edits_preserve_unrequested_attributes(self, complete):
        complete.return_value = {"f1": "same same set same same"}
        result = ai.direct(request("Make these beams 8 degrees wide", 1))["designs"][0]
        self.assertEqual(
            (result["zoom"], result["gain"], result["travel"], result["fade"]),
            (8, 1, 0.65, 0.8),
        )
        complete.return_value = {"f1": "same same same slow less"}
        result = ai.direct(request("Make fades slower and use smaller movements", 1))[
            "designs"
        ][0]
        self.assertEqual((result["fade"], result["travel"]), (1.32, 0.39))
        complete.return_value = {"f1": "same set set set set"}
        result = ai.direct(request("Zoom 14, fade 1.5s, gain 115% and travel 45%", 1))[
            "designs"
        ][0]
        self.assertEqual(
            (result["zoom"], result["gain"], result["travel"], result["fade"]),
            (14, 1.15, 0.45, 1.5),
        )

    def test_invalid_selection_or_private_context_never_reaches_model(self, complete):
        for update in [
            {"file": "private.mov"},
            {"color": "private"},
            {"cut": 1},
            {"peak": 101},
            {"center": -101},
            {"angle": float("nan")},
            {"time": 0},
            {
                "current": {
                    "style": "fan",
                    "gain": 1,
                    "zoom": 25,
                    "travel": 0.5,
                    "fade": 0.3,
                    "reason": "private name",
                }
            },
        ]:
            data = request()
            data["frames"][1].update(update)
            with self.assertRaises(ValueError):
                ai.direct(data)
        for data in [
            request("", 0),
            request("", 17),
            request("zoom 77"),
            request("gain -2"),
            request("x" * 1601),
            {**request(), "filename": "private"},
        ]:
            with self.assertRaises(ValueError):
                ai.direct(data)
        complete.assert_not_called()

    def test_invalid_output_can_fall_back_without_touching_the_draft(self, complete):
        good = "fan same narrow same more"
        for response in [
            None,
            {},
            {"f1": good},
            {"f1": good, "f2": good, "f3": good},
            {"f1": good, "f2": good + " other"},
            {"f1": good, "f2": None},
            {"f1": good, "f2": "blackout same same same same"},
        ]:
            complete.return_value = response
            with self.assertRaises(ai.ModelError):
                ai.direct(request())

    def test_no_inferred_movement_across_camera_cuts_and_dark_frames(self, complete):
        data = request()
        data["frames"][0].update(
            cut=True,
            current={"style": "hold", "gain": 1, "zoom": 22, "travel": 0, "fade": 0.2},
        )
        data["frames"][1].update(
            peak=1,
            current={
                "style": "blackout",
                "gain": 0,
                "zoom": 18,
                "travel": 0,
                "fade": 0.5,
            },
        )
        complete.return_value = {
            "f1": "sweep same wide slow more",
            "f2": "fan same wide fast more",
        }
        with self.assertRaises(ai.ModelError):
            ai.direct(data)
        complete.return_value = {
            "f1": "hold same wide slow still",
            "f2": "same same wide slow still",
        }
        output = ai.direct(data)["designs"]
        self.assertIn("camera cut", output[0]["reason"])
        self.assertEqual(output[1]["gain"], 0)
