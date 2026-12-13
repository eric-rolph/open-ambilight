"""Offline console monitor tests. No adapters, services or external sockets."""
import io
import struct
import unittest
from unittest.mock import patch

import bridge
from scripts import console_input as receiver


SOURCE = "192.0.2.10"


def art(u=0, seq=0, data=b"\x12\x34", physical=0):
    return b"Art-Net\0\0P" + struct.pack(">HBB", 14, seq, physical) + struct.pack(
        "<H", u) + struct.pack(">H", len(data)) + data


class Request:
    def __init__(self, raw):
        self.raw = io.BytesIO(raw)
        self.response = bytearray()

    def makefile(self, *_args):
        return self.raw

    def sendall(self, data):
        self.response.extend(data)


class ConsoleTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(receiver.socket, "socket", side_effect=AssertionError("No sockets")))
        self.clock = self.enterContext(patch.object(receiver.time, "monotonic", return_value=100.0))
        self.sacn = bridge.SacnBridge()

    def test_source_and_interface_validation(self):
        for addr in ["0.0.0.0", "", "example.com", "239.2.1.2", "255.255.255.255", "::1"]:
            with self.assertRaises(receiver.argparse.ArgumentTypeError):
                receiver.ipv4(addr)
        for proto, first in [("artnet", -1), ("artnet", 32768), ("sacn", 0), ("sacn", 64000)]:
            with self.assertRaises(ValueError):
                receiver.Console(proto, SOURCE, first)

    def test_filters_artnet_source_sequence_and_expiry_per_universe(self):
        console = receiver.Console("artnet", SOURCE, 55)
        header = struct.pack(">4sBBHH", b"OAC1", 0, 0, 55, 0)
        console.receive(art(55), "192.0.2.20")
        console.receive(art(1), SOURCE)
        self.assertEqual(console.snapshot(), header)
        console.receive(art(56, 255), SOURCE)
        console.receive(art(56, 1, b"\x56\x78"), SOURCE)
        console.receive(art(56, 255), SOURCE)
        console.receive(art(56, 2, physical=2), SOURCE)
        self.clock.return_value += 1
        self.assertEqual(console.snapshot(), header[:-1] + b"\x01" + struct.pack(">HHH", 2, 1000, 2) + b"\x56\x78")
        console.receive(art(56), SOURCE)
        self.assertTrue(console.snapshot().endswith(b"\x12\x34"))
        self.clock.return_value += 1
        console.receive(art(55), SOURCE)
        self.clock.return_value += 1.5
        self.assertEqual(console.snapshot()[8:12], b"\x00\x01\x00\x01")
        self.clock.return_value += 1
        self.assertEqual(console.snapshot(), header)

    def test_artdmx_sanitizes_lengths_versions_and_opcodes(self):
        self.assertEqual(receiver.artdmx(art(32767, 10, bytes(512))).universe, 32767)
        for data in [b"", art(32768), art()[:-1], art() + b"x", art(data=b"123"),
                     art(data=bytes(514)), b"X" + art()[1:], art()[:9] + bytes(3) + art()[12:]]:
            self.assertIsNone(receiver.artdmx(data))

    def test_sacn_cid_termination_and_mapping(self):
        console = receiver.Console("sacn", SOURCE, 63998)
        data = self.sacn._build_e131_packet(63999, bytes(512))
        console.receive(data, SOURCE)
        held = console.snapshot()
        self.assertEqual(held, struct.pack(">4sBBHHHHH", b"OAC1", 1, 0, 63998, 1, 2, 0, 512) + bytes(512))
        foreign = bridge.SacnBridge()
        console.receive(foreign._build_e131_packet(63999, b"\x01", True), SOURCE)
        self.assertEqual(console.snapshot(), held)
        console.receive(self.sacn._build_e131_packet(63999, bytes(512), True), SOURCE)
        self.assertEqual(len(console.snapshot()), 10)
        console.receive(foreign._build_e131_packet(63999, b"\x01"), SOURCE)
        self.assertEqual(console.snapshot()[-1], 1)

    def test_sacn_rejects_malformed_and_unsupported_packets(self):
        data = self.sacn._build_e131_packet(1, bytes(512))
        for n, value in [(4, 0), (16, 0), (21, 8), (38, 0), (43, 1), (108, 201),
                         (110, 1), (112, 128), (112, 32), (114, 0), (115, 0),
                         (117, 1), (118, 0), (122, 0), (124, 2), (125, 221)]:
            self.assertIsNone(receiver.sacn(data[:n] + bytes([value]) + data[n+1:]), n)
        self.assertIsNone(receiver.sacn(data[:-1]))
        self.assertIsNone(receiver.sacn(b""))

    def test_only_allowed_page_can_read_the_snapshot(self):
        console = receiver.Console("artnet", SOURCE, None)
        console.receive(art(), SOURCE)

        def post(method="POST", path="/api/console", host="127.0.0.1:5194", peer="127.0.0.1",
                 origin=receiver.ORIGIN, key="console"):
            raw = (f"{method} {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\n"
                   f"X-Studio-Input: {key}\r\nContent-Length: 0\r\n\r\n").encode()
            req = Request(raw)
            receiver.handler(console)(req, (peer, 1234), object())
            headers, body = req.response.split(b"\r\n\r\n", 1)
            self.assertNotIn(b"Access-Control-Allow-Origin: *", headers)
            return int(headers.split()[1]), body

        self.assertEqual(post("OPTIONS", key=""), (204, b""))
        self.assertEqual(post(), (200, console.snapshot()))
        for bad in [{"key": ""}, {"origin": "null"}, {"origin": "http://127.0.0.1:5192"},
                    {"peer": SOURCE}, {"path": "/api/other"}, {"host": "example.com:5194"}]:
            self.assertEqual(post(**bad)[0], 403)


if __name__ == "__main__":
    unittest.main()
