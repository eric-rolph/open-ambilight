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


def color_request():
    data = request("A blue opening. Bring back the ice on the final look.")
    data["mode"] = "color"
    for n, frame in zip((2, 16), data["frames"]):
        frame.update(number=n, palette=["#000000", "#22ddff", "#FFCCBB"])
    return data


@patch.object(ai, "_complete")
class TestReferencePlan(unittest.TestCase):
    def test_color_drop_and_brightest_picture_are_distinct(self, complete):
        data = request("Open in midnight blue, build to gold on the drop, then return to blue.", 4)
        data["mode"] = "color"
        for frame, n in zip(data["frames"], (1, 3, 8, 12)):
            frame.update(number=n, palette=["#111111", "#223344", "#eeffaa"])
        data["frames"][1]["level"] = 93
        marker = {"kind": "drop", "at": 21.055, "confidence": 0.92}
        data["frames"][2]["music"] = marker
        complete.return_value = {"f1": "midnight", "f3": "ice", "f8": "gold", "f12": "blue"}
        out = ai.direct(data)["colors"]
        self.assertEqual([(r["n"], r["choice"]) for r in out],
                         [(1, "midnight"), (3, "ice"), (8, "gold"), (12, "blue")])
        payload = complete.call_args.args[0]
        self.assertIn("original interpretation", payload["messages"][0]["content"])
        self.assertEqual(json.loads(payload["messages"][1]["content"])["music"], {"f8": marker})
        props = payload["response_format"]["json_schema"]["schema"]["properties"]
        self.assertEqual(props["f8"]["enum"], ["gold"])
        self.assertNotIn("gold", props["f3"]["enum"])
        complete.return_value["f3"] = "gold"
        with self.assertRaises(ai.ModelError):
            ai.direct(data)
        data["brief"] = "Open in midnight blue, build to gold at the brightest look, then return to blue."
        complete.return_value["f8"] = "ice"
        self.assertEqual(ai.direct(data)["colors"][1], {"n": 3, "choice": "gold"})
        data["brief"] = "On the drop, use gold."
        complete.return_value = {"f1": "keep", "f3": "keep", "f8": "gold", "f12": "keep"}
        self.assertEqual(ai.direct(data)["colors"][2], {"n": 8, "choice": "gold"})
        complete.return_value["f3"] = "white"
        with self.assertRaises(ai.ModelError):
            ai.direct(data)

    def test_motion_only_changes_mapped_drops_and_keeps_frame_numbers(self, complete):
        keep = "same same same same same"
        data = request(count=4)
        for frame, n in zip(data["frames"], (1, 3, 7, 14)):
            frame["number"] = n
            frame["current"]["style"] = "cross"
        data["frames"][1]["music"] = {"kind": "drop", "at": 10.25, "confidence": 1}
        data["frames"][2]["music"] = {"kind": "hit", "at": 12.5, "confidence": 0}
        data["frames"][3]["music"] = {"kind": "drop", "at": 15, "confidence": 0.8}
        complete.return_value = {
            "f1": keep, "f3": "fan same set same same", "f7": keep, "f14": "fan same set same same",
        }
        for brief in ("On the drop use a fan, zoom 8", "drop fan zoom 8", "During the drops, fan zoom 8"):
            data["brief"] = brief
            out = ai.direct(data)["designs"]
            self.assertEqual([(r["style"], r["zoom"]) for r in out],
                             [("cross", 20), ("fan", 8), ("cross", 20), ("fan", 8)])
            payload = complete.call_args.args[0]
            body = json.loads(payload["messages"][1]["content"])
            self.assertEqual(list(body["music"]), ["f3", "f7", "f14"])
            self.assertEqual(body["music"]["f3"]["at"], 10.25)
        complete.return_value["f1"] = "fan same same same same"
        with self.assertRaises(ai.ModelError):
            ai.direct(data)

    def test_unmapped_drop_and_bad_music_are_rejected_before_the_model(self, complete):
        for data in (request(), color_request()):
            data["brief"] = "Gold on the drop"
            data["frames"][0]["music"] = {"kind": "beat", "at": 3, "confidence": 0.9}
            with self.assertRaisesRegex(ValueError, "Align a drop"):
                ai.direct(data)
            data["brief"] = "Reference"
            event = {"kind": "drop", "at": 3, "confidence": 0.8}
            for bad in (
                None, [], {"kind": "drop"}, {**event, "kind": "artist"},
                {**event, "filename": "private.wav"}, {**event, "at": float("nan")},
                {**event, "at": 86401}, {**event, "confidence": True}, {**event, "confidence": 1.01},
            ):
                data["frames"][0]["music"] = bad
                with self.assertRaisesRegex(ValueError, "music event"):
                    ai.direct(data)
        complete.assert_not_called()

    def test_palette_direction_tracks_original_frames_across_gaps(self, complete):
        complete.return_value = {"f16": "ice", "f2": "blue"}
        data = color_request()
        result = ai.direct(data, override="custom-provider")
        self.assertEqual(
            result,
            {"colors": [{"n": 2, "choice": "blue"}, {"n": 16, "choice": "ice"}]},
        )
        payload = complete.call_args.args[0]
        self.assertEqual(payload["model"], "custom-provider")
        body = json.loads(payload["messages"][1]["content"])
        self.assertEqual(body["brief"], data["brief"])
        self.assertEqual(list(body["frames"]), ["f2", "f16"])
        self.assertEqual(
            body["frames"]["f16"],
            [2.5, 34, 50, False, "#ffee66", data["frames"][1]["palette"]],
        )
        fmt = payload["response_format"]["json_schema"]
        self.assertTrue(fmt["strict"])
        schema = fmt["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["f2", "f16"])
        for key in schema["required"]:
            choices = schema["properties"][key]["enum"]
            self.assertEqual(len(set(choices)), 22)
            self.assertTrue({"source", "keep", "rainbow", "limePink", "cyanAmber"} <= set(choices))

    def test_literal_colors_are_pinned_only_for_complete_directives(self, complete):
        for brief, pair in [
            ("Look 2 blue, look 16 gold", ["blue", "gold"]),
            ("Only frame #16 red", ["keep", "crimson"]),
            ("All rainbow", ["rainbow", "rainbow"]),
        ]:
            data = {**color_request(), "brief": brief}
            complete.return_value = dict(zip(("f2", "f16"), pair))
            self.assertEqual([r["choice"] for r in ai.direct(data)["colors"]], pair)
            fmt = complete.call_args.args[0]["response_format"]["json_schema"]
            props = fmt["schema"]["properties"]
            self.assertEqual([v["enum"] for v in props.values()], [[p] for p in pair])
            complete.return_value["f16"] = "white"
            with self.assertRaises(ai.ModelError):
                ai.direct(data)
        with self.assertRaisesRegex(ValueError, "unlocked frame"):
            ai.direct({**color_request(), "brief": "Cue 1 teal"})
        data = {**color_request(), "brief": "Look 2 blue, then drift into moonlight"}
        complete.return_value = {"f2": "blue", "f16": "ice"}
        self.assertEqual(ai.direct(data)["colors"][1]["choice"], "ice")
        schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
        self.assertEqual(len(schema["properties"]["f2"]["enum"]), 22)

    def test_visual_peak_is_reserved_across_a_gap_and_model_controls_the_build(self, complete):
        data = request("Open in midnight blue, build to gold at the brightest look, then return to blue.", 5)
        data["mode"] = "color"
        for frame, n, level, area in zip(
            data["frames"], (1, 2, 4, 5, 6), (7, 30, 30, 8, 6), (50, 32, 66, 78, 40)
        ):
            frame.update(number=n, level=level, area=area, palette=["#100011", "#221133", "#335566"])
        colors = {"f1": "midnight", "f2": "rose", "f4": "gold", "f5": "teal", "f6": "blue"}
        complete.return_value = colors
        self.assertEqual([r["choice"] for r in ai.direct(data)["colors"]], list(colors.values()))
        props = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]
        self.assertEqual(props["f4"]["enum"], ["gold"])
        self.assertNotIn("gold", props["f2"]["enum"])
        self.assertIn("amber", props["f5"]["enum"])
        for field, value in (("f4", "white"), ("f2", "gold"), ("f6", "pink")):
            complete.return_value = {**colors, field: value}
            with self.assertRaises(ai.ModelError):
                ai.direct(data)
        data["brief"] = "Avoid gold at the peak. Use rose or blue."
        complete.return_value = {k: "rose" for k in colors}
        ai.direct(data)
        props = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]["properties"]
        self.assertEqual(len(props["f4"]["enum"]), 22)

    def test_invalid_palette_or_selection_never_reaches_model(self, complete):
        for patch in (
            {"number": 2},
            {"number": 1},
            {"number": 17},
            {"number": 16.0},
            {"palette": ["#001122", "#fbc", "#556677"]},
            {"palette": ["#AABBCC"] * 2},
            {"palette": ["#112233", "#445566", None]},
            {"name": "private cue"},
        ):
            data = color_request()
            data["frames"][-1].update(patch)
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                ai.direct(data)
        for data in (
            {**request(), "mode": "color"},
            {**request(), "mode": "other"},
            {**color_request(), "path": "private.mov"},
        ):
            with self.assertRaises(ValueError):
                ai.direct(data)
        complete.assert_not_called()

    def test_reject_entire_palette_plan_for_missing_rows_or_unknown_colors(self, complete):
        for result in (
            None,
            {"f2": "keep"},
            {"f2": "amber", "f16": "source", "f5": "ice"},
            {"f1": "amber", "f2": "source"},
            {"f2": "rainbow", "f16": "#123456"},
            {"f2": "blue", "f16": ["white"]},
            {"f2": "teal", "f16": "warm\ncomment"},
        ):
            complete.return_value = result
            with self.subTest(result=result), self.assertRaises(ai.ModelError):
                ai.direct(color_request())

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

    def test_motion_preserves_original_numbers_but_returns_selection_order(self, complete):
        data = request("Look #5 zoom 8.")
        data["frames"][0]["number"] = 2
        data["frames"][1]["number"] = 5
        complete.return_value = {"f2": "same same same same same", "f5": "same same set same same"}
        result = ai.direct(data)["designs"]
        self.assertEqual([(row["n"], row["zoom"]) for row in result], [(1, 20), (2, 8)])
        packet = complete.call_args.args[0]
        self.assertEqual(list(json.loads(packet["messages"][1]["content"])["frames"]), ["f2", "f5"])
        complete.reset_mock()
        for brief in ("Frame 1 gain 50%", "Cue 3 fan", "After shot 4 use brighter beams"):
            with self.assertRaisesRegex(ValueError, "unlocked frame"):
                ai.direct({**data, "brief": brief})
        del data["frames"][0]["number"]
        with self.assertRaises(ValueError):
            ai.direct(data)
        complete.assert_not_called()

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
