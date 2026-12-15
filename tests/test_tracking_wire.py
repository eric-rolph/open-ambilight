"""Mutation checks for the player-to-wire acceptance test. No sockets."""
import base64
import shutil
import unittest

from scripts import check_tracking_wire as wire


@unittest.skipUnless(shutil.which("node") and (wire.ROOT / "node_modules/jiti").exists(), "requires npm ci")
class TrackingWireTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = wire.render()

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
