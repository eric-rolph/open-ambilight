"""Offline regression tests for the opt-in live provider check."""
import os
from pathlib import Path
import shutil
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import check_ai_tracking as probe


API = probe.model_routes.api
MODEL = "local-model"
DRAFT = {
    "aim": ["cue 2 fixture 1 pan -15 only", "cue 2 fixture 1 tilt 12 track", "cue 2 fixture 1 zoom 18 track"],
    "optics": ["cue 2 fixture 1 indexedgobo 2@reverse33 track", "cue 2 fixture 1 blade4b 23% track",
               "cue 2 fixture 1 moduleturn -25% track"],
    "pattern": ["cue 2 fixture 1 gobo dots track", "cue 4 fixture 1 gobo release"],
    "level": ["cue 2 fixture 2 cell 3 level 40% track"],
    "color": ["cue 2 fixture 2 cell 3 color #1428ad track"],
    "playback": ["executor 1 step 1 fixture 1 pan 38 track"],
    "fan": ["executor 1 step 1 fixture 2 cells 4-6 level 20% to 80% track"],
    "assertion": ["executor 1 step 2 assert fixture 2 cell 5 level"],
}


class TrackingProbeTests(unittest.TestCase):
    @patch.dict(os.environ, {"OPENROUTER_API_KEY": "placeholder"})
    @patch.object(API, "models", return_value=[MODEL])
    @patch.object(API, "complete")
    @patch.object(probe, "studio", return_value={"head": "Test head", "strip": "Test strip"})
    def test_hosted_probe_requires_opt_in_and_records_actual_route(self, studio, complete, discover):
        with self.assertRaisesRegex(ValueError, "cloud access"):
            probe.check("openrouter", MODEL)
        discover.assert_not_called()
        complete.side_effect = [{"commands": DRAFT[name]} for name in probe.BRIEFS]
        report = probe.check("openrouter", MODEL, cloud=True)
        self.assertFalse(report["local"])
        self.assertEqual(report["provider"], "openrouter")
        self.assertTrue(all(call.args[:2] == ("openrouter", MODEL) for call in complete.call_args_list))
        with self.assertRaisesRegex(ValueError, "sections only"):
            probe.check("cue_worker", MODEL, cloud=True)

    @patch.dict(os.environ, {"OPEN_AMBILIGHT_CUSTOM_BASE_URL": "https://example.invalid/v1"})
    @patch.object(API, "models")
    def test_remote_configuration_refused_before_discovery(self, discover):
        with self.assertRaisesRegex(ValueError, "cloud access"):
            probe.check("custom", MODEL)
        discover.assert_not_called()

    @patch.object(API, "models", return_value=[])
    @patch.object(API, "complete")
    def test_no_fallback_to_another_model(self, complete, discover):
        with self.assertRaisesRegex(ValueError, "local catalog"):
            probe.check("lmstudio", MODEL)
        complete.assert_not_called()

    @patch.object(API, "models", return_value=[MODEL])
    @patch.object(API, "complete")
    @patch.object(probe, "studio", return_value={"head": "Synthetic cue stack"})
    def test_wrong_direction_rejected_before_replay(self, studio, complete, discover):
        complete.return_value = {"commands": ["cue 2 fixture 1 pan 15 only", *DRAFT["aim"][1:]]}
        with self.assertRaisesRegex(ValueError, "aim request failed"):
            probe.check("lmstudio", MODEL)
        studio.assert_called_once_with("context")
        complete.assert_called_once()

    @unittest.skipUnless(shutil.which("node") and (probe.ROOT / "node_modules/jiti").exists(), "requires npm ci")
    @patch.object(API, "models", return_value=[MODEL])
    @patch.object(API, "complete")
    def test_schema_then_studio_then_wire(self, complete, discover):
        complete.side_effect = [{"commands": DRAFT[name]} for name in probe.BRIEFS]
        report = probe.check("lmstudio", MODEL)
        self.assertEqual(complete.call_count, 8)
        self.assertEqual(report["commands"], 13)
        self.assertEqual(report["programming"], {"zoomOwner": "operator", "zoom": 23, "overrideRejected": True,
                                                  "restoredOwner": "assistant", "trackedCues": 4})
        self.assertTrue(report["local"])
        self.assertEqual(report["emitters"], {"fanPeaks": [51, 128, 204], "reclaimed": [255, 128, 255]})
        self.assertEqual(report["decoded"]["pixel"], [12, 24, 102])
        self.assertEqual(report["rejected"], ["protected pan", "missing cell", "unmapped zoom", "unmapped optics"])
        self.assertEqual(report["executor"], {"goPan": 38, "offPan": -15})
        self.assertAlmostEqual(report["decoded"]["pan"], -15, places=2)
        # A red response passes the syntax contract but fails the requested color.
        with self.assertRaisesRegex(ValueError, "requested blue"):
            probe.studio(commands={**DRAFT, "color": ["cue 2 fixture 2 cell 3 color #ff0000 track"]})


if __name__ == "__main__":
    unittest.main()
