"""Check the Director qualification apparatus without a provider or equipment."""
from copy import deepcopy
import hashlib
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import compare_direction as comparison
import qualify_direction as qa


def report(model="local"):
    baseline = dict(id="baseline", metrics={"encodedSha256": "a"}, frames=[{"time": 0}], concept={}, adaptation={})
    case = dict(id="strip", brief="Test", request={}, fixtures=[{}], duration=12, moments=[],
                digest="music", wavSha256="wav", mapHash="grid",
                candidates=[baseline, dict(id=model, frames=[{"time": 0}])])
    return dict(protocol=1, revision="test", cases=[case])


class DirectionTests(unittest.TestCase):
    def test_join_keeps_failed_trials_and_one_baseline(self):
        second = report("second")
        second["cases"][0]["candidates"][1] = dict(id="second", error="Timed out")
        result = comparison.join([report(), second])
        self.assertEqual(result["failed"], 1)
        cases = result["cases"][0]["candidates"]
        self.assertEqual([c["id"] for c in cases], ["baseline", "local", "second"])
        self.assertEqual(cases[-1]["source"], 1)

    def test_reject_mismatches(self):
        with self.assertRaises(ValueError):
            comparison.join([report(), report()])
        for field in ("digest", "wavSha256", "mapHash", "request", "fixtures", "moments", "brief"):
            second = report("second")
            second["cases"][0][field] = "changed"
            with self.assertRaises(ValueError):
                comparison.join([report(), second])
        for index in (0, 1):
            second = report("second")
            second["cases"][0]["candidates"][index]["frames"][0]["time"] = 1
            with self.assertRaises(ValueError):
                comparison.join([report(), second])

    def test_pcm_is_temporary_and_media_binding_hashes_the_container(self):
        with TemporaryDirectory() as path:
            source = Path(path)
            for name in qa.REHEARSALS.values():
                with wave.open(str(source / name), "wb") as track:
                    track.setparams((2, 2, 44100, 0, "NONE", "NONE"))
                    track.writeframes(bytes(20))
            with TemporaryDirectory() as work:
                scanned = qa.recordings(source, Path(work))
                for key, filename in qa.REHEARSALS.items():
                    self.assertEqual(scanned[key]["fileHash"], hashlib.sha256((source / filename).read_bytes()).hexdigest())
                    self.assertEqual((Path(work) / (key + ".pcm")).read_bytes(), bytes(20))
            self.assertEqual(len(list(source.iterdir())), 2)

    def test_timeout_does_not_substitute_baseline_or_publish_a_draft(self):
        def direct(data, complete, override):
            return complete(dict(messages=[{}, dict(content="example")], temperature=.7))

        with TemporaryDirectory() as work, patch.object(qa.ai_director, "direct", side_effect=direct), \
                patch.object(qa.ai_director, "_complete", side_effect=qa.ai_director.ModelError("timeout")):
            result = qa.trial(report()["cases"][0], "small", {}, Path(work), Path(work))
            self.assertEqual(result["error"], "timeout")
            self.assertEqual(result["attempts"][0]["error"], "timeout")
            self.assertEqual(list(Path(work).iterdir()), [])

    def test_failures_reach_exit_status_and_keep_intact_evidence(self):
        case = report()["cases"][0]
        with TemporaryDirectory() as work, patch.object(qa, "studio", return_value=[deepcopy(case)]), \
                patch.object(qa, "trial", side_effect=[dict(id="baseline", attempts=[], elapsed=1),
                                                      dict(id="small", attempts=[], elapsed=1, error="test")]), \
                patch.object(qa.subprocess, "check_output", return_value="test"), patch("builtins.print"):
            out = Path(work) / "new"
            self.assertEqual(qa.run(out, model="small"), 1)
            self.assertEqual(json.loads((out / "report.json").read_text())["failed"], 1)
            with self.assertRaises(FileExistsError):
                qa.run(out)
