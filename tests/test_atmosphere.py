"""No network, devices or clock delays. Simulate the single-operator protocol."""
import struct
import unittest
from unittest.mock import Mock, patch

import bridge


def frame(universe=1, value=255):
    return struct.pack(">4sHHH", b"OAD1", 1, 0, universe) + bytes([value]) * 512


class ManualTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(bridge.socket, "socket", side_effect=AssertionError("No sockets")))
        self.enterContext(patch.object(bridge.time, "sleep"))
        self.clock = self.enterContext(patch.object(bridge.time, "monotonic", return_value=4.0))
        self.art = Mock(connected=True, start_universe=3)
        self.sacn = Mock(connected=False, start_universe=1)
        self.route = bridge.STUDIO_ROUTE
        self.setup_desk()

    def setup_desk(self, spec="haze-2dx:24:511"):
        self.desk = bridge.StudioDmx(self.art, self.sacn, spec)
        self.opened = self.desk.request(self.route + "/open", "open", b"")
        self.token = self.opened["token"]

    def packet(self, kind="", payload=None):
        path = self.route if not kind else bridge.ATMOS_ROUTE + "/" + kind
        return self.desk.request(path, self.token, payload if payload is not None else b"")

    def lease(self):
        self.packet(payload=frame())
        return self.packet("lease")["lease"]

    def hold(self, key, levels=(25, 100), raw=None):
        data = bytes.fromhex(key) + bytes(levels) + (frame() if raw is None else raw)
        return self.packet("hold", data)

    def reserved(self):
        return [c.args[1] for c in self.art.send_universe.call_args_list if c.args[0] == 26]

    def test_requires_exact_opt_in_profile_and_one_output(self):
        for spec in ["", "fog-1600", "fog-1600:0:1", "fog-1600:2:0", "fog-1600:32766:8",
                     "haze-2dx:1:512", "haze-4d:3:3", "fog-1600:1:2:3", "fog-1600:1:+1"]:
            with self.assertRaises(ValueError):
                bridge.StudioDmx(self.art, self.sacn, spec)
        self.sacn.connected = True
        with self.assertRaises(ValueError):
            bridge.StudioDmx(self.art, self.sacn, "fog-1600:2:1")
        self.setup_desk(None)
        self.assertNotIn("atmosphere", self.opened)
        with self.assertRaises(ValueError):
            self.packet("lease")
        self.art.send_universe.assert_not_called()

    def test_no_light_frame_can_claim_the_reserved_universe_or_start_a_machine(self):
        self.assertEqual(self.opened["atmosphere"]["channel"], 511)
        with self.assertRaises(PermissionError):
            self.packet("lease")
        with self.assertRaises(ValueError):
            self.packet(payload=frame(24))
        self.art.send_universe.assert_not_called()
        key = self.lease()
        self.assertEqual(self.reserved(), [bridge.DARK])
        self.packet(payload=frame())
        with self.assertRaises(PermissionError):
            self.hold(key)
        self.assertTrue(all(x == bridge.DARK for x in self.reserved()))

    def test_haze_requires_fresh_nonce_fixed_levels_and_rejects_replay(self):
        key = self.lease()
        renewed = self.hold(key)["lease"]
        self.assertNotEqual(key, renewed)
        self.assertEqual(self.reserved()[-1], bytes(510) + bytes([255, 68]))
        with self.assertRaises(PermissionError):
            self.hold(key)
        self.assertEqual(self.reserved()[-3:], [bridge.DARK] * 3)
        with self.assertRaises(PermissionError):
            self.hold(renewed)
        with self.assertRaises(ValueError):
            self.packet("lease")

    def test_ordinary_blackout_release_expiry_and_disconnect_all_clear_the_unit(self):
        for stop in ["regular", "blackout", "off", "watchdog", "disconnect", "shutdown", "server-timeout"]:
            self.setup_desk()
            key = self.hold(self.lease())["lease"]
            if stop == "regular":
                self.packet(payload=frame())
            elif stop == "blackout":
                self.packet(payload=frame(value=0))
            elif stop == "off":
                self.packet("off")
            elif stop == "disconnect":
                self.desk.request(self.route + "/stop", self.token, b"")
            else:
                self.clock.return_value += 3 if stop == "server-timeout" else .21
                self.desk.expire(closing=stop == "shutdown")
            self.assertEqual(self.reserved()[-3:], [bridge.DARK] * 3, stop)
            with self.assertRaises((PermissionError, ValueError)):
                self.hold(key)

    def test_clock_cannot_be_extended_by_repeated_renewals(self):
        key = self.lease()
        for _ in range(9):
            self.clock.return_value += .10
            key = self.hold(key)["lease"]
        self.clock.return_value += .11
        with self.assertRaises(PermissionError):
            self.hold(key)
        self.assertEqual(self.reserved()[-1], bridge.DARK)

    def test_invalid_levels_and_changed_addresses_release_instead_of_holding(self):
        for levels, data in [((26, 5), frame()), ((25, 30), frame()), ((10, 0), frame()),
                             ((25, 101), frame()), ((25, 100), frame(24)), ((25, 100), b"bad")]:
            self.setup_desk()
            key = self.hold(self.lease())["lease"]
            with self.assertRaises(ValueError):
                self.hold(key, levels, data)
            self.assertEqual(self.reserved()[-1], bridge.DARK)

    def test_fog_single_slot_and_sacn_shutdown(self):
        self.art.connected = False
        self.sacn.connected = True
        self.setup_desk("fog-1600:11:512")
        key = self.hold(self.lease(), (10, 0))["lease"]
        self.assertIn(((11, bytes(511) + bytes([31]), False), {}), self.sacn.send_universe.call_args_list)
        with self.assertRaises(ValueError):
            self.hold(key, (10, 1))
        self.desk.expire(closing=True)
        ends = [c.args for c in self.sacn.send_universe.call_args_list if c.args[0] == 11][-6:]
        self.assertEqual(ends, [(11, bridge.DARK, False)] * 3 + [(11, bridge.DARK, True)] * 3)


if __name__ == "__main__":
    unittest.main()
