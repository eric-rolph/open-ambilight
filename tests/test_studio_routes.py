"""Per-node routing at the packet boundary. No network, devices or actual sockets."""
import argparse
import io
import json
import struct
import unittest
from unittest.mock import MagicMock, patch

import bridge


API = bridge.STUDIO_ROUTE
ART = {"protocol": "artnet", "ip": "192.0.2.11", "first": 1, "last": 3, "start": 0}
SACN = {"protocol": "sacn", "ip": "192.0.2.12", "first": 2, "last": 3, "start": 63998}
PLAN = {"version": 1, "routes": [
    SACN, ART,
    dict(ART, ip=SACN["ip"], first=3, start=100),
    dict(ART, first=32768, last=32768, start=32767),
    dict(SACN, ip="192.0.2.14", first=3, start=1),
]}


def frame(*universes, masked=False):
    header = struct.pack(">4sHH", b"OAD2" if masked else b"OAD1", len(universes), 0)
    live = b"".join(struct.pack(">H", u) + bytes([u & 255]) * 512 for u in universes)
    return header + live + (b"\x01" + bytes(63)) * (len(universes) if masked else 0)


def args(**overrides):
    params = dict(studio_dmx=True, studio_routes="routes.json", artnet_ip=None, sacn_ip=None,
                  artnet_universe=0, sacn_universe=1, dmx_source_ip="192.0.2.4")
    params.update(overrides)
    return argparse.Namespace(**params)


def wire(udp):
    return [call.args for call in udp.sendto.call_args_list]


class StudioRoutesTest(unittest.TestCase):
    def setUp(self):
        self.udp = self.enterContext(patch.object(bridge.socket, "socket",
                                                  side_effect=AssertionError("No real sockets")))
        self.enterContext(patch.object(bridge.time, "sleep"))

    def load(self, raw):
        with patch("builtins.open", return_value=io.BytesIO(raw)):
            return bridge.StudioRoutes.from_file("routes.json")

    def desk(self):
        self.sacn, self.art, self.side, self.mirror = self.sinks = [MagicMock() for _ in range(4)]
        self.udp.side_effect = self.sinks
        routes = self.load(json.dumps(PLAN).encode())
        self.addCleanup(routes.close)
        return bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)

    def test_sparse_mapping_mirrors_sequences_and_handshake(self):
        desk = self.desk()
        info = desk.request(API + "/open", "open", b"")
        self.assertEqual(info, {
            "ok": True, "version": 2, "routePlan": PLAN, "holdMask": True, "token": info["token"],
            "outputs": ["Art-Net", "sACN"], "maxUniverse": 32768, "maxUniverses": 4096,
        })
        self.assertEqual(self.udp.call_count, 4)
        for sink in self.sinks:
            sink.bind.assert_not_called()
            sink.sendto.assert_not_called()
        for _ in range(2):
            desk.request(API, info["token"], frame(1, 3, 32768))
        for udp, dest, port, addresses, levels in [
            (self.art, "192.0.2.11", 6454, [0, 2, 32767], [1, 3, 0]),
            (self.side, "192.0.2.12", 6454, [100], [3]),
            (self.sacn, "192.0.2.12", 5568, [63999], [3]),
            (self.mirror, "192.0.2.14", 5568, [1], [3]),
        ]:
            packets = wire(udp)
            self.assertEqual([dst for _, dst in packets], [(dest, port)] * (2 * len(addresses)))
            self.assertEqual([data[-512:] for data, _ in packets], [bytes([n]) * 512 for n in levels] * 2)
            if port == 6454:
                self.assertEqual([int.from_bytes(d[14:16], "little") for d, _ in packets], addresses * 2)
                self.assertEqual([d[12] for d, _ in packets], [1] * len(addresses) + [2] * len(addresses))
            else:
                self.assertEqual([int.from_bytes(d[113:115], "big") for d, _ in packets], addresses * 2)
                self.assertEqual([d[111] for d, _ in packets], [0, 1])

    def test_unmapped_universe_rejects_whole_frame_before_emitting_anything(self):
        desk = self.desk()
        token = desk.request(API + "/open", "open", b"")["token"]
        with self.assertRaisesRegex(ValueError, "U4"):
            desk.request(API, token, frame(3, 4))
        for udp in self.sinks:
            udp.sendto.assert_not_called()
        desk.request(API, token, frame(3))
        with self.assertRaisesRegex(ValueError, "Disconnect"):
            desk.request(API, token, frame(1, 3))
        for udp in self.sinks:
            self.assertEqual(udp.sendto.call_count, 1)

    def test_stop_watchdog_and_shutdown_hold_mask_then_terminate_only_sacn(self):
        desk = self.desk()
        for mode in ("stop", "watchdog", "shutdown"):
            for udp in self.sinks:
                udp.reset_mock()
            token = desk.request(API + "/open", "open", b"")["token"]
            desk.request(API, token, frame(3, masked=True))
            if mode == "stop":
                desk.request(API + "/stop", token, b"")
            else:
                desk._last_input -= 3
                desk.expire(closing=mode == "shutdown")
            for udp in self.sinks:
                dark = b"\x03" + bytes(511)
                if udp in (self.sacn, self.mirror):
                    self.assertEqual([d[112] for d, _ in wire(udp)], [0] * 4 + [64] * 3)
                    self.assertEqual([d[126:] for d, _ in wire(udp)[1:]], [dark] * 6)
                else:
                    self.assertEqual([d[18:] for d, _ in wire(udp)[1:]], [dark] * 3)
            with self.assertRaises(ValueError if mode == "shutdown" else PermissionError):
                desk.request(API, token, frame(3))

    def test_failed_destination_does_not_block_release_of_others(self):
        desk = self.desk()
        token = desk.request(API + "/open", "open", b"")["token"]
        self.sacn.sendto.side_effect = BlockingIOError("queue full")
        with self.assertRaisesRegex(OSError, "192.0.2.12:5568 universe 63999"):
            desk.request(API, token, frame(3))
        self.assertEqual(self.sacn.sendto.call_count, 7)
        self.assertEqual([d[112] for d, _ in wire(self.mirror)], [0] * 4 + [64] * 3)
        for udp in (self.art, self.side, self.mirror):
            self.assertEqual(wire(udp)[-1][0][-512:], bytes(512))
        with self.assertRaises(PermissionError):
            desk.request(API, token, frame(3))

    def test_bad_shape_numbers_ips_limits_and_conflicts_before_sockets(self):
        for invalid in [
            [], None, {}, dict(PLAN, version=True), dict(PLAN, extra=0), dict(PLAN, version=1.0),
            *[dict(PLAN, routes=rows) for rows in [
                [], None, [ART] * 129, [[]], [dict(ART, extra=1)], [dict(ART, protocol="Art-Net")],
                [dict(ART, start=-1)], [dict(ART, start=32766)], [dict(SACN, start=0)],
                [dict(SACN, start=63999)], [dict(ART, first=0)], [dict(ART, last=32769)],
                [dict(ART, first=4)], [dict(ART, last=3.0)], [dict(ART, start=False)],
                [dict(ART, first="1")], [dict(ART, last=4096), SACN],
                [ART, dict(ART, first=3, last=4, start=10)],
                [ART, dict(ART, first=4, last=5, start=2)],
                *[[dict(ART, ip=ip)] for ip in (
                    "0.1.2.3", "224.0.0.1", "1.2.3.255", "1.2.3.0", "1.2.3.04", "localhost",
                    "127.1", "192.0.2.1:6454", "::1", "1.2.3.4 ", "1.2.3.256", 123, None,
                )],
            ]],
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.load(json.dumps(invalid).encode())
        self.udp.assert_not_called()

    def test_strict_file_format(self):
        raw = json.dumps(PLAN).encode()
        for invalid in [
            b"\xef\xbb\xbf" + raw, raw + b"\xff", raw + bytes(65537 - len(raw)), b"[" * 4000,
            raw.replace(b'"version": 1', b'"version": 1e0'),
            raw.replace(b'"version": 1', b'"version": 0, "versi\\u006fn": 1'),
            raw.replace(b'"ip":', b'"ip": "192.0.2.25", "ip":'),
        ]:
            with self.assertRaises(ValueError):
                self.load(invalid)
        self.udp.assert_not_called()
        self.udp.side_effect = [MagicMock() for _ in range(4)]
        self.load(raw.ljust(65536)).close()

    def test_unambiguous_cli_only(self):
        for options in [args(studio_dmx=False), args(artnet_ip="192.0.2.1"), args(sacn_ip="192.0.2.1"),
                        args(studio_atmosphere="fog-1600:7:1"), args(artnet_universe=2), args(sacn_universe=4)]:
            with self.assertRaisesRegex(SystemExit, "--studio-routes"):
                bridge.start_server(options)
        self.udp.assert_not_called()

    def test_partial_bind_failure_closes_all_sockets_before_server(self):
        first, second = MagicMock(), MagicMock()
        second.bind.side_effect = OSError("no adapter")
        self.udp.side_effect = [first, second]
        with (patch("builtins.open", return_value=io.BytesIO(json.dumps(PLAN).encode())),
              patch.object(bridge, "_serve") as server,
              self.assertRaisesRegex(SystemExit, "--dmx-source-ip")):
            bridge.start_server(args())
        server.assert_not_called()
        for udp in (first, second):
            udp.bind.assert_called_once_with(("192.0.2.4", 0))
            udp.sendto.assert_not_called()
            udp.close.assert_called_once_with()

    def test_cli_honors_source_and_closes_all_routes_on_server_error(self):
        self.udp.side_effect = sinks = [MagicMock() for _ in range(4)]
        with (patch("builtins.open", return_value=io.BytesIO(json.dumps(PLAN).encode())),
              patch.object(bridge, "_serve", side_effect=OSError("port in use")),
              self.assertRaisesRegex(OSError, "port in use")):
            bridge.start_server(args())
        for udp in sinks:
            udp.bind.assert_called_once_with(("192.0.2.4", 0))
            udp.setblocking.assert_called_once_with(False)
            udp.sendto.assert_not_called()
            udp.close.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
