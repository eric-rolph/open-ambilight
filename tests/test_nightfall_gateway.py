"""Real production encoder, local-only bridge, independent receiver and mutation checks."""

import base64
import copy
import shutil
import unittest

from scripts import check_nightfall_gateway as bench


@unittest.skipUnless(shutil.which("node") and (bench.ROOT / "node_modules/jiti").exists(), "requires npm ci")
class NightfallGateway(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.show = bench.render()
        cls.frames, cls.held = bench.check_show(cls.show)

    def test_changed_address_cue_and_hold_mask_stop_before_transport(self):
        patch = copy.deepcopy(self.show["units"])
        patch[-1]["slot"] -= 1
        with self.assertRaisesRegex(ValueError, "assignment"):
            bench.assignment(patch)
        first = self.show["frames"][0]
        wire = bytearray(base64.b64decode(first["wire"]))
        wire[-1] ^= 128
        for field, bad, msg in (("cue", 8, "transition"), ("wire", base64.b64encode(wire), "hold")):
            show = dict(self.show, frames=[{**first, field: bad}, *self.show["frames"][1:]])
            with self.assertRaisesRegex(ValueError, msg):
                bench.check_show(show)

    def test_mode_specific_motor_colour_and_cell_damage(self):
        # Independently tamper one encoded slot while keeping all target values intact.
        correct = self.show["frames"][0]
        for universe, slot, expected in [
            (1, 1, "Pan"),
            (1, 3, "Tilt"),
            (1, 11, "Zoom"),
            (1, 9, "Dimmer"),
            (15, 13, "CMY"),
            (21, 11, "RGBW"),
            (22, 7, "CMY"),
            (26, 89, "RGBW cell 20"),
            (36, 192, "RGB cell 64"),
            (101, 24, "RGB cell 8"),
        ]:
            with self.subTest(universe=universe, slot=slot):
                wire = bytearray(base64.b64decode(correct["wire"]))
                wire[10 + 514 * (universe - 1) + slot - 1] ^= 128
                first = dict(correct, wire=base64.b64encode(wire))
                bad = dict(self.show, frames=[first, *self.show["frames"][1:]])
                with self.assertRaisesRegex(ValueError, expected):
                    bench.check_show(bad)

    def test_localhost_bridge_synced_release_and_refusal_of_changed_packets(self):
        sent, received = bench.collect(self.frames)
        report = bench.check_packets(sent, received, self.frames, self.held)
        self.assertEqual(report["totalDatagrams"], 17232)
        self.assertEqual(report["comparedSlotBytes"], 8739328)
        self.assertEqual(report["artSync"], 83)
        self.assertEqual(report["sacnSync"], 80)
        self.assertEqual(report["holdReleasePackets"], 606)
        self.assertEqual(report["sacnTerminations"], 303)
        self.assertTrue(report["revokedWriterRejected"])
        self.assertTrue(all(addr[0] == "127.0.0.1" for _, addr, _ in received))
        # Match the bad sender and receiver to simulate emitter bugs that a
        # simple paired byte comparison would miss.
        for packet, byte, message in [
            (0, 12, "ArtDmx"),
            (1, 108, "sACN"),
            (202, 8, "ArtSync"),
            (203, 44, "sACN sync"),
            (16320, 18, "ArtDmx"),
            (-1, 112, "sACN"),
        ]:
            with self.subTest(packet=packet):
                src, dst = sent.copy(), received.copy()
                raw = bytearray(src[packet][-1])
                raw[byte] ^= 0x40
                src[packet] = (*sent[packet][:-1], bytes(raw))
                dst[packet] = (*received[packet][:-1], bytes(raw))
                with self.assertRaisesRegex(ValueError, message):
                    bench.check_packets(src, dst, self.frames, self.held)


if __name__ == "__main__":
    unittest.main()
