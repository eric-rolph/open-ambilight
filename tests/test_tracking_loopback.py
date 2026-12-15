"""Studio's two real UDP outputs. Only numeric loopback and OS-assigned test ports."""
import socket
import struct
import time
import unittest

import bridge
from scripts import console_input


HOST = "127.0.0.1"
ROUTE = bridge.STUDIO_ROUTE


def frame(pose, blue):
    # U1 holds pan/tilt (1–4) and zoom (10–11) across the DMX mask boundary.
    # Shutter and dimmer in between must go dark.
    # U5 carries strip cell 3 plus a nonzero sentinel at slot 512.
    slots = {
        1: pose[:4] + bytes([0, 0, 15, 200, 0]) + pose[4:] + bytes(501),
        5: bytes(6) + bytes([0, 0, blue]) + bytes(502) + b"\x9f",
    }
    records = b"".join(struct.pack(">H512s", u, data) for u, data in slots.items())
    masks = b"\x0f\x06" + bytes(126)
    return struct.pack(">4sHH", b"OAD2", 2, 0) + records + masks, slots


class TrackingLoopbackTests(unittest.TestCase):
    def setUp(self):
        self.receivers = []
        for name, encoder, start in (
            ("artnet", bridge.ArtNetBridge, 0),
            ("sacn", bridge.SacnBridge, 257),
        ):
            udp = self.enterContext(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                udp.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            udp.bind((HOST, 0))
            udp.settimeout(1)
            sender = encoder(HOST, start_universe=start, port=udp.getsockname()[1], source_ip=HOST)
            self.addCleanup(sender.close)
            self.assertEqual(sender._sock.getsockname()[0], HOST)
            self.receivers.append((sender, udp, console_input.Console(name, HOST, start)))
        self.desk = bridge.StudioDmx(self.receivers[0][0], self.receivers[1][0])

    def receive(self, levels, index, terminated=False):
        for sender, udp, console in self.receivers:
            art = console.protocol == "artnet"
            if art and terminated:
                continue
            with self.subTest(protocol=console.protocol, frame=index):
                seen = set()
                for _ in levels:
                    raw, peer = udp.recvfrom(2048)
                    self.assertEqual(peer, sender._sock.getsockname())
                    packet = (console_input.artdmx if art else console_input.sacn)(raw)
                    self.assertIsNotNone(packet)
                    u = packet.universe - console.start + 1
                    self.assertNotIn(u, seen)
                    seen.add(u)
                    self.assertEqual(packet.sequence, index + int(art))
                    self.assertEqual(packet.terminated, terminated)
                    self.assertEqual(packet.slots, levels[u])
                    console.receive(raw, peer[0])
                self.assertEqual(seen, set(levels))
                snapshot = console.snapshot()
                expected = {} if terminated else levels
                header = struct.pack(">4sBBHH", b"OAC1", int(not art), 0, console.start, len(expected))
                self.assertEqual(snapshot[:10], header)
                decoded = {}
                for u, _, size, data in struct.iter_unpack(">HHH512s", snapshot[10:]):
                    self.assertEqual(size, 512)
                    decoded[u] = data
                self.assertEqual(decoded, expected)

    def exercise(self, loss):
        token = self.desk.request(ROUTE + "/open", "open", b"")["token"]
        # The same −15° / 12° / 18° target as the local model check.
        final_pose = bytes.fromhex("78 e3 8b 60 4a aa")
        for i, (pose, blue) in enumerate([(bytes(6), 51), (final_pose, 102)]):
            raw, levels = frame(pose, blue)
            self.desk.request(ROUTE, token, raw)
            self.receive(levels, i)
        if loss:
            time.sleep(bridge.STUDIO_TIMEOUT + 0.05)
            self.desk.expire()
        else:
            self.desk.request(ROUTE + "/stop", token, b"")
        dark = {1: final_pose[:4] + bytes(5) + final_pose[4:] + bytes(501), 5: bytes(512)}
        for i in range(2, 8):
            self.receive(dark, i, terminated=i >= 5)
        with self.assertRaises(PermissionError):
            self.desk.request(ROUTE, token, raw)
        for _, udp, _ in self.receivers:
            udp.setblocking(False)
            with self.assertRaises(BlockingIOError):
                udp.recvfrom(2048)

    def test_operator_stop(self):
        self.exercise(loss=False)

    def test_input_loss(self):
        self.exercise(loss=True)
