"""Mutation checks for the player-to-wire acceptance test. No sockets."""
import base64
import csv
import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest

from scripts import check_tracking_wire as wire


@unittest.skipUnless(shutil.which("node") and (wire.ROOT / "node_modules/jiti").exists(), "requires npm ci")
class TrackingWireTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.artifacts = {}
        cls.frames = wire.render(cls.artifacts)

    def test_bench_is_the_tested_show_with_blank_unrouted_equipment_records(self):
        saved = json.loads(self.artifacts["Tracking.show.json"])
        self.assertEqual(saved["format"], "open-ambilight/6")
        self.assertEqual(len(saved["fixtures"]), 3)
        self.assertEqual(sum(e["action"] == "reclaim" for e in saved["take"]), 3)
        self.assertEqual(saved["master"], 1)
        sheet = self.artifacts["Equipment-check.csv"].decode("utf-8-sig")
        rows = list(csv.DictReader(sheet.splitlines()))
        self.assertEqual([r["Fixture ID"] for r in rows], ["head", "wash", "strip", "strip"])
        for row in rows:
            self.assertEqual(row["Project"], saved["name"])
            self.assertEqual(row["Destinations"], "No route plan")
            fields = list(row)[list(row).index("Serial or UID"):]
            self.assertTrue(all(row[k] in ("", "N/A") for k in fields))
            self.assertEqual(row["Disposition"], "")

    def test_bench_links_the_report_to_both_files_and_preserves_existing_records(self):
        report = dict(frames=len(self.frames), slotBytesCompared=0, p99IntervalMs=0, maxIntervalMs=0,
                      oad2Sha256="test-only")
        with TemporaryDirectory() as tmp:
            folder = Path(tmp) / "bench"
            wire.write_bench(folder, self.artifacts, report)
            result = json.loads((folder / "Loopback.json").read_bytes())
            self.assertFalse(result["physicalVerification"])
            text = (folder / "Expected-results.md").read_text(encoding="utf-8")
            for start, phase, _ in wire.LOOKS:
                self.assertIn(f"| {start / 1000:.3f} | {phase} |", text)
            self.assertIn("Green 60% | Red 100%", text)
            self.assertIn("Yellow 80% | Cyan 40%", text)
            for name, data in self.artifacts.items():
                self.assertEqual((folder / name).read_bytes(), data)
                digest = hashlib.sha256(data).hexdigest()
                self.assertEqual(result["benchFiles"][name], digest)
                self.assertIn(digest, text)
            with self.assertRaises(FileExistsError):
                wire.write_bench(folder, self.artifacts, report)

    def corrupt(self, ms, byte, message):
        frames = list(self.frames)
        index = ms // 25
        packet = bytearray(base64.b64decode(frames[index]["packet"]))
        packet[byte] ^= 0x01
        frames[index] = {**frames[index], "packet": base64.b64encode(packet)}
        with self.assertRaisesRegex(ValueError, message):
            wire.verify(frames)

    def test_recorded_take_and_hold(self):
        checked, stop, visits = wire.verify(self.frames)
        self.assertEqual(len(checked), 920)
        self.assertEqual([r["showMs"] for r in visits if r["hostMs"] in (21000, 22500, 22750)],
                         [12400, 13900, 13900])
        self.assertFalse(any(stop[3] + stop[4]))
        self.assertEqual(stop[1][490:494], bytes([64, 0, 0, 74]))
        # No neighboring cell should be touched by a targeted live Assert.
        self.assertEqual(checked[486][1][3][-6:], bytes([0, 51, 0, 0, 0, 51]))
        self.assertEqual(checked[486][1][4][:6], bytes([102, 0, 0, 0, 51, 0]))

    def test_rejects_wrong_pose_wheel_and_cell(self):
        head = 10 + 470
        self.corrupt(2000, head, "pan acceleration exceeded")
        self.corrupt(2000, head + 9, "Unexpected zoom response")
        self.corrupt(1900, head + 1, "pan missed")
        self.corrupt(3900, head + 3, "tilt missed")
        self.corrupt(5900, head + 10, "zoom missed")
        self.corrupt(12000, head + 23, "U1.494")
        self.corrupt(13500, head + 22, "U1.493")
        self.corrupt(2150, 10 + 514 + 511, "U3.512")
        self.corrupt(12150, 10 + 2 * 514, "U4.1")
        self.corrupt(12300, 10 + 3 * 514 + 84, "U7.85")

    def test_rejects_blackout_or_mask_regression(self):
        self.corrupt(22500, 10 + 470 + 22, "U1.493")
        self.corrupt(22725, 10 + 470 + 7, "U1.478")
        self.corrupt(0, -256, "hold mask")

    def test_rejects_truncation_and_clock_drift(self):
        with self.assertRaisesRegex(ValueError, "number of player frames"):
            wire.verify(self.frames[:-1])
        frames = list(self.frames)
        frames[1] = {**frames[1], "time": 0}
        with self.assertRaisesRegex(ValueError, "Bad player clock"):
            wire.verify(frames)


if __name__ == "__main__":
    unittest.main()
