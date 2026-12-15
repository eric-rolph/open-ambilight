"""Selection-only Patch Studio planner tests with a synthetic local decoder."""
import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai
from patch_plan import CATALOG, PREFIX
from show_plan import CATALOG as SHOW_MODES

BASE = {"count": 192, "universe": 12, "channel": 8, "universeCount": 48, "conflicts": 0,
        "groups": {"truss": 96, "wings": 48, "floor": 48}, "kinds": {"moving_head": 192},
        "modes": sorted(CATALOG)}


def request(brief, **changes):
    return {"task": "plan", "brief": brief, "context": PREFIX + json.dumps(dict(BASE, **changes))}


@patch.object(ai, "_complete")
class PatchPlanTests(unittest.TestCase):
    def test_mode_first_then_patch_and_exact_selector_free_receipt(self, complete):
        brief = "Use Rivale 42 on these fixtures and repatch from 25.001 in snake order with a gap of 2"
        complete.return_value = {"patch": "patch 25.001 pack snake gap 2 limit 0 together", "mode": "mode rivale-42"}
        self.assertEqual(ai.direct(request(brief)), {"commands": [
            "mode rivale-42", "patch 25.001 pack snake gap 2 limit 0 together",
        ]})
        payload = complete.call_args.args[0]
        self.assertFalse(payload["stream"])
        self.assertNotIn("tools", payload)
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["mode", "patch"])
        for key, line in complete.return_value.items():
            pattern = schema["properties"][key]["pattern"]
            self.assertTrue(re.fullmatch(pattern, line))
            self.assertFalse(re.fullmatch(pattern, "fixtures 1-192 " + line))

    def test_all_catalog_modes_and_conservative_family_defaults(self, complete):
        self.assertEqual(CATALOG, set(SHOW_MODES[1:-1].split("|")))
        pairs = [("mode " + m, m) for m in CATALOG] + [
            ("Use Ayrton Rivale Profile", "rivale-42"), ("Switch to Lucius extended", "lucius-68"),
            ("Convert to Vari-Lite VL3600 Profile IP", "vl3600-49"), ("Use VL3600 54 ch", "vl3600-54"),
            ("Swap Rivale for GLP JDC1 Easy", "jdc1-easy-11"),
            ("Use X4 Bar 20 SPixH", "x4-bar-20-89"), ("Mode Proteus Lucius", "lucius-43"),
            ("Use Rogue R2X Wash 54CH MS", "rogue-r2x-wash-54-ms"),
            ("Use Rogue R2X Wash 54CH", "rogue-r2x-wash-54"),
            ("Use Rogue R2X Wash 33 ch MS", "rogue-r2x-wash-33-ms"),
        ]
        for brief, mode in pairs:
            complete.return_value = {"mode": "mode " + mode}
            with self.subTest(brief=brief):
                self.assertEqual(ai.direct(request(brief)), {"commands": ["mode " + mode]})
                schema = complete.call_args.args[0]["response_format"]["json_schema"]["schema"]
                self.assertEqual(set(schema["properties"]), {"mode"})
        complete.return_value = {"patch": "patch 7.001 pack number gap 0 limit 0 together"}
        self.assertEqual(ai.direct(request("Patch our Rivale units from 7.001")), {"commands": [complete.return_value["patch"]]})

    def test_patch_policies_orders_limits_and_creative_bounds(self, complete):
        for brief, expected in [
            ("Repatch", "patch 12.008 pack number gap 0 limit 0 together"),
            ("Patch 32768.512 holes address gap 511 limit 512 separate",
             "patch 32768.512 holes address gap 511 limit 512 separate"),
            ("Patch at universe 42 channel 11 left to right with 8 fixtures per universe",
             "patch 42.011 pack left gap 0 limit 8 together"),
            ("Fix conflicts in reverse order", "patch 12.008 preserve reverse gap 0 limit 0 together"),
            ("Pack from 7.3 by group, leave 2 spare channels, limit 16",
             "patch 7.003 pack number gap 2 limit 16 separate"),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {"patch": expected}
                self.assertEqual(ai.direct(request(brief)), {"commands": [expected]})
        brief = "Design a clean patch for each group to shorten cable runs"
        for method in ("holes snake", "pack left", "preserve address"):
            line = f"patch 12.008 {method} gap 0 limit 0 separate"
            complete.return_value = {"patch": line}
            self.assertEqual(ai.direct(request(brief)), {"commands": [line]})
        for wrong in ("patch 12.008 pack right gap 0 limit 0 separate", "patch 12.008 pack left gap 1 limit 0 separate",
                      "patch 12.008 pack left gap 0 limit 0 together", "patch 13.008 pack left gap 0 limit 0 separate"):
            complete.return_value = {"patch": wrong}
            with self.subTest(wrong=wrong), self.assertRaises(ai.ModelError):
                ai.direct(request(brief))

    def test_labels_circuits_notes_and_operator_supplied_numbers(self, complete):
        for brief, lines in [
            ("Label Stage left and assign circuits LX every 8", ["label Stage left", "circuits LX every 8"]),
            ("Label Wash (L), circuit A.3, focus Downstage left and center",
             ["label Wash (L)", "circuit A.3", "focus Downstage left and center"]),
            ("Focus Lead singer, watts 23, cable 5.5", ["focus Lead singer", "watts 23", "cable 5.5"]),
            ("Assign 120.500 W per fixture and 8.125m cable", ["watts 120.5", "cable 8.125"]),
            ("Set wattage to 0 and cable length to 100000 meters", ["watts 0", "cable 100000"]),
            ("circuits Balcony every 8192", ["circuits Balcony every 8192"]),
        ]:
            with self.subTest(brief=brief):
                complete.return_value = {c.split()[0]: c for c in lines}
                self.assertEqual(ai.direct(request(brief)), {"commands": lines})

    def test_invalid_summary_fails_before_inference(self, complete):
        for key in BASE:
            data = dict(BASE)
            del data[key]
            with self.subTest(missing=key), self.assertRaises(ValueError):
                ai.direct(dict(request("Repatch"), context=PREFIX + json.dumps(data)))
        for key, invalid in (
            ("count", 0), ("count", 8193), ("count", True), ("universe", 0), ("universe", 32769),
            ("channel", 0), ("channel", 513), ("universeCount", -1), ("universeCount", 32769),
            ("conflicts", False), ("conflicts", 8193), ("conflicts", 0.5), ("groups", {"truss": 191}),
            ("groups", {"truss": 192, "wings": 0}), ("groups", {"truss": 191, "floor": True}),
            ("kinds", {"mover": 192}), ("kinds", ["moving_head"]), ("modes", ["missing"]),
            ("modes", [{}]), ("modes", ["rivale-42"] * 2), ("private", "local name"),
        ):
            with self.subTest(key=key, value=invalid), self.assertRaises(ValueError):
                ai.direct(request("Repatch", **{key: invalid}))
        for raw in ("bad", "null", "[]", '{"count":100,' + json.dumps(BASE)[1:]):
            with self.assertRaises(ValueError):
                ai.direct(dict(request("Repatch"), context=PREFIX + raw))
        complete.assert_not_called()

    def test_rejects_inferred_ratings_unknown_models_and_unsafe_actions(self, complete):
        for brief in ("Use the typical watts for Rivale 42", "Estimate cable length", "Watts 100001",
                      "Watts -10", "cable 3.4567", "cable NaN", "use 120 amps", "mode 42", "mode rivale-55",
                      "Use Lucius or Rivale", "Use VL3600 54 standard", "Keep existing Rivale fixtures",
                      "Use Rogue R2X extended", "Use Rogue R2X 55 MS", "Use Rogue R2X MS",
                      "mode JDC1 extended", "patch -1.001", "patch 0.123", "patch 1.000", "patch 32769.001",
                      "patch 1.513", "patch 3.001 gap -1", "patch 3.001 gap 512", "patch 3.001 limit 513",
                      "patch 3.001 and patch 4.001", "patch from 23", "patch 1.001 gap 1.5",
                      "circuits LX every 0", "circuits LX every 8193", "circuits LX", "label =BAD",
                      "label " + "a" * 65, "focus " + "b" * 121, "circuit A and circuits B every 9",
                      "patch fixtures 1-10", "patch entire rig", "enable fixtures", "repatch and send output",
                      "connect to Art-Net", "repatch and flash", "patch and arm hardware"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(request(brief))
        for modes in ([], ["rivale-65"], ["lucius-43"]):
            with self.assertRaises(ValueError):
                ai.direct(request("Use Rivale", modes=modes))
        complete.assert_not_called()

    def test_rejects_omission_and_out_of_scope_substitutions_after_decoding(self, complete):
        for response in (None, [], {}, {"mode": "mode rivale-42"}, {"mode": "mode rivale-65", "watts": "watts 50"},
                         {"mode": "mode rivale-42", "watts": "watts 51"},
                         {"mode": "mode rivale-42", "watts": "watts 50", "cable": "cable 1"},
                         {"mode": "mode rivale-42", "watts": "watts 50\npatch 1.001"},
                         {"mode": "mode rivale-42", "watts": 50},
                         {"mode": "mode rivale-42", "watts": "mode rivale-42"}):
            complete.return_value = response
            with self.subTest(response=response), self.assertRaises(ai.ModelError):
                ai.direct(request("Use Rivale 42 and watts 50"))


if __name__ == "__main__":
    unittest.main()
