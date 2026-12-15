"""Offline verification of the Studio bridge. No sockets are opened."""
import io
import json
import struct
import unittest
from unittest.mock import patch

import bridge


class Sink:
    def __init__(self):
        self.packets = []

    def sendto(self, data, address):
        self.packets.append((data, address))


class Request:
    def __init__(self, raw):
        self.raw = io.BytesIO(raw)
        self.response = bytearray()

    def makefile(self, *_args):
        return self.raw

    def settimeout(self, _seconds):
        pass

    def sendall(self, data):
        self.response.extend(data)


class Disabled:
    connected = False


def frame(records, heads=()):
    return (struct.pack(">4sHH", b"OAD1", len(records), len(heads))
            + b"".join(struct.pack(">H", u) + slots for u, slots in records)
            + b"".join(struct.pack(">HH", index, pos) for index, pos in heads))


class StudioTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(bridge.socket, "socket", side_effect=AssertionError("No real sockets")))
        self.enterContext(patch.object(bridge.time, "sleep"))
        self.art = bridge.ArtNetBridge(start_universe=2)
        self.art.ip, self.art._sock = "192.0.2.1", Sink()
        self.sacn = bridge.SacnBridge(start_universe=10)
        self.sacn.ip, self.sacn._sock = "192.0.2.2", Sink()
        self.desk = bridge.StudioDmx(self.art, self.sacn)
        self.aim = bytes([255, 255, 0, 0])
        self.live = bytes(504) + self.aim + bytes([100, 128, 255, 0])
        self.dark = bytes(504) + self.aim + bytes(4)
        self.data = frame([(1, bytes([1]) * 512), (5, self.live)], [(1, 504)])
        self.route = bridge.STUDIO_ROUTE

    def connect(self):
        return self.desk.request(self.route + "/open", "open", b"")["token"]

    def post(self, path, token, body=b"", *, studio=True, peer="127.0.0.1",
             host="localhost:8080", origin="http://127.0.0.1:3000"):
        # Drive BaseHTTPRequestHandler with an in-memory HTTP request and fake wire.
        hand = bridge.make_handler(
            ".", *(Disabled() for _ in range(5)), self.art, self.sacn,
            *(Disabled() for _ in range(6)), "http://localhost:8080", 8080,
            self.desk if studio else None,
        )
        raw = (f"POST {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\n"
               f"Content-Length: {len(body)}\r\nX-Studio-Session: {token}\r\n"
               "Content-Type: application/octet-stream\r\n\r\n").encode() + body
        req = Request(raw)
        hand(req, (peer, 49152), object())
        headers, payload = req.response.split(b"\r\n\r\n", 1)
        if path.startswith(self.route):
            self.assertNotIn(b"Access-Control-Allow-Origin: *", headers)
        return int(headers.split()[1]), json.loads(payload)

    def test_wire_format_and_sparse_address_offsets(self):
        token = self.connect()
        self.assertEqual(self.desk.request(self.route, token, self.data)["universes"], 2)
        packets = self.art._sock.packets
        self.assertEqual(len(packets), 2)
        self.assertEqual(packets[1][1], ("192.0.2.1", 6454))
        self.assertEqual(packets[1][0], bytes.fromhex("4172742d4e6574000050000e010006000200") + self.live)
        packets = self.sacn._sock.packets
        self.assertEqual(len(packets), 2)
        packet, address = packets[1]
        self.assertEqual(address, ("192.0.2.2", 5568))
        self.assertEqual(len(packet), 638)
        self.assertEqual(packet[16:22], bytes.fromhex("726e00000004"))
        self.assertEqual(packet[38:44], bytes.fromhex("725800000002"))
        self.assertEqual(packet[108:126], bytes.fromhex("6400000000000e720b02a100000001020100"))
        self.assertEqual(packet[126:], self.live)

    def test_direct_disconnect_and_control_loss_keep_positions(self):
        for mode in ("stop", "expire", "shutdown"):
            self.art._sock.packets.clear()
            self.sacn._sock.packets.clear()
            token = self.connect()
            self.desk.request(self.route, token, self.data)
            with self.assertRaises(ValueError):
                self.connect()
            if mode == "stop":
                self.desk.request(self.route + "/stop", token, b"")
            else:
                self.desk._last_input -= 3
                self.desk.expire(closing=mode == "shutdown")
            # Three redundant black frames, followed by three sACN terminations.
            self.assertEqual(len(self.art._sock.packets), 8)
            self.assertEqual(len(self.sacn._sock.packets), 14)
            self.assertEqual(self.art._sock.packets[-2][0][18:], bytes(512))
            self.assertEqual(self.art._sock.packets[-1][0][18:], self.dark)
            self.assertEqual(self.sacn._sock.packets[3][0][126:], self.dark)
            self.assertEqual([p[112] for p, _ in self.sacn._sock.packets[1::2]], [0, 0, 0, 0, 64, 64, 64])
            with self.assertRaises(ValueError if mode == "shutdown" else PermissionError):
                self.desk.request(self.route, token, self.data)

    def test_custom_mode_masks_are_per_record_and_hold_only_selected_bytes(self):
        status, result = self.post(self.route + "/open", "open")
        self.assertEqual(status, 200)
        self.assertTrue(result["holdMask"])
        token = result["token"]
        slots = bytes(range(256)) * 2
        body = b"OAD2" + frame([(2, bytes([9]) * 512), (11, slots)])[4:]
        mask = (1 << 0).to_bytes(64, "little") + sum(1 << i for i in (3, 9, 208, 511)).to_bytes(64, "little")
        for bad in (body, body + mask[:-1], body + mask + b"x", body[:6] + b"\0\1" + body[8:] + mask):
            with self.assertRaises(ValueError):
                self.desk.request(self.route, token, bad)
        self.assertFalse(self.art._sock.packets)
        self.desk.request(self.route, token, body + mask)
        self.assertEqual(self.art._sock.packets[1][0][18:], slots)
        self.desk._last_input -= 3
        self.desk.expire()
        self.assertEqual(self.art._sock.packets[-2][0][18:], bytes([9]) + bytes(511))
        dark = bytes(v if i in (3, 9, 208, 511) else 0 for i, v in enumerate(slots))
        self.assertEqual(self.art._sock.packets[-1][0][18:], dark)
        self.assertEqual(self.sacn._sock.packets[-1][0][126:], dark)

    def test_direct_unicast_write_failure_revokes_session_and_darkens_peer(self):
        for failed, peer, header, count in (
            (self.art, self.sacn, 126, 7),
            (self.sacn, self.art, 18, 4),
        ):
            with self.subTest(failed=failed.ip):
                self.desk = bridge.StudioDmx(self.art, self.sacn)
                peer._sock.packets.clear()
                token = self.connect()
                with patch.object(failed._sock, "sendto", side_effect=OSError("adapter offline")) as send:
                    self.assertEqual(self.post(self.route, token, self.data)[0], 502)
                    # Even when blackout writes keep failing, the old writer must be revoked.
                    self.assertEqual(self.post(self.route, token, self.data)[0], 403)
                    self.assertEqual(send.call_count, 8 if failed is self.art else 14)
                packets = [packet for packet, _ in peer._sock.packets]
                self.assertEqual(len(packets), count * 2)
                self.assertEqual([p[header:] for p in packets[1::2]], [self.live] + [self.dark] * (count - 1))
                self.assertTrue(all(p[header:] == bytes(512) for p in packets[2::2]))
                if peer is self.sacn:
                    self.assertEqual([p[112] for p in packets[1::2]], [0, 0, 0, 0, 64, 64, 64])
                self.assertNotEqual(self.connect(), token)

    def test_reject_entire_bad_frame_before_udp(self):
        token = self.connect()
        for bad in [
            self.data[:-1], b"OAD1", self.data + b"x", b"XXXX" + self.data[4:],
            frame([]), frame([(1, self.live), (1, self.live)]),
            frame([(0, self.live)]), frame([(1, self.live), (32767, self.live)]),
            frame([(1, self.live)], [(1, 1)]), frame([(1, self.live)], [(0, 505)]),
            frame([(1, self.live)], [(0, 100), (0, 107)]),
        ]:
            with self.assertRaises(ValueError):
                self.desk.request(self.route, token, bad)
        self.assertFalse(self.sacn._sock.packets)
        self.assertFalse(self.art._sock.packets)

    def test_a_late_frame_cannot_relight_an_expired_desk(self):
        token = self.connect()
        self.desk.request(self.route, token, self.data)
        self.desk._last_input -= 3
        with self.assertRaises(PermissionError):
            self.desk.request(self.route, token, self.data)
        self.assertEqual(self.art._sock.packets[-1][0][18:], self.dark)
        self.assertNotEqual(self.connect(), token)

    def test_large_wall_bypasses_the_legacy_64k_frame_limit(self):
        data = frame([(i, bytes(512)) for i in range(1, 1178)])
        self.assertEqual(len(data), 604986)
        status, result = self.post(self.route, self.connect(), data)
        self.assertEqual(status, 200)
        self.assertEqual(result["universes"], 1177)
        self.assertEqual(len(self.art._sock.packets), 1177)
        self.assertEqual(len(self.sacn._sock.packets), 1177)

    def test_local_only_and_no_legacy_contention(self):
        for options in [
            {"peer": "192.0.2.9"}, {"origin": "http://example.org"}, {"host": "example.org"},
            {"origin": "null"}, {"origin": "http://localhost.example.org"},
        ]:
            self.assertEqual(self.post(self.route + "/open", "open", **options)[0], 403)
        self.assertEqual(self.post(self.route + "/open", "open", studio=False)[0], 503)
        status, data = self.post(self.route + "/open", "open")
        self.assertEqual(status, 200)
        self.assertEqual(data["maxUniverse"], 32766)
        self.assertEqual(data["outputs"], ["Art-Net", "sACN"])
        self.assertEqual(self.post(self.route, "unknown", self.data)[0], 403)
        self.assertEqual(self.post("/api/frame", "", bytes(6))[0], 503)
        self.assertEqual(self.post(self.route, data["token"], self.data)[0], 200)
        self.assertEqual(self.post(self.route + "/stop", data["token"])[0], 200)

    def test_legacy_route_still_sends_split_rgb_and_per_universe_sequences(self):
        self.assertEqual(self.post("/api/frame", "", bytes(513), studio=False), (200, {"ok": True, "leds": 171}))
        self.assertEqual([len(p) - 18 for p, _ in self.art._sock.packets], [510, 4])
        self.assertEqual([len(p) - 126 for p, _ in self.sacn._sock.packets], [510, 3])
        self.art.send_frame(bytes(6))
        self.sacn.send_frame(bytes(6))
        self.art.send_frame(bytes(513))
        self.sacn.send_frame(bytes(513))
        self.assertEqual([p[12] for p, _ in self.art._sock.packets], [1, 1, 2, 3, 2])
        self.assertEqual([p[111] for p, _ in self.sacn._sock.packets], [0, 0, 1, 2, 1])


if __name__ == "__main__":
    unittest.main()
