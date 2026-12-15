"""Sensor watch regression suite. Wire tests only bind loopback and temporary ports."""

import io
import json
import socket
import struct
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from scripts import rdm_watch as watch
from scripts import rig_discovery as rig

IP = "127.0.0.2"
CID = bytes.fromhex("11223344556647778899aabbccddeeff")
DEVICE = bytes.fromhex("00112233445546778899AABBCCDDEEF1")
SOURCE = bytes.fromhex("7ff010203040")
DEST = bytes.fromhex("7ff000000004")
CHILD = bytes.fromhex("7ff000000005")
INFO = bytes.fromhex("0100 0010 0102 12345678 0041 02 03 0001 0000 01")
DEFINITION = bytes.fromhex("00000101 fe70 04e2 0000 02bc 02") + b"LED engine"
VALUE = bytes.fromhex("00 02bc 0000 02bc 0000")
BASE = [
    "--interface",
    "127.0.0.1/8",
    "--node",
    IP,
    "--controller-uid",
    SOURCE.hex(),
    "--uid",
    CHILD.hex(),
    "--sensor",
    "0",
]
EXPECTED = [(0x60, b"", INFO), (0x200, b"\0", DEFINITION), (0x201, b"\0", VALUE)]


def pdu(data):
    return struct.pack(">BH", 240, 3 + len(data)) + data


def message(data):
    return b"ASC-E1.17\0\0\0" + struct.pack(">I", len(data)) + data


def response(cmd, payload):
    msg = bytes((204, 1, 24 + len(payload))) + SOURCE + cmd[3:9] + bytes((cmd[15], 0, 0, 0, 0, 0x21))
    msg += cmd[21:23] + bytes([len(payload)]) + payload
    return msg + struct.pack(">H", sum(msg))


class Watch(unittest.TestCase):
    def run_watch(self, args, status=0):
        with tempfile.TemporaryDirectory() as folder, redirect_stderr(io.StringIO()):
            out = Path(folder) / "trace.jsonl"
            args = [*args, "--output", str(out)]
            with patch.object(watch.time, "sleep"):
                self.assertEqual(watch.main(args), status)
            raw = out.read_bytes()
            with self.assertRaises(SystemExit):
                watch.main(args)
            self.assertEqual(raw, out.read_bytes())
            return [json.loads(row) for row in raw.splitlines()]

    def test_demo_no_network_and_no_overwrite(self):
        with patch("socket.socket", side_effect=AssertionError("no sockets")):
            rows = self.run_watch(["demo"])
        self.assertTrue(rows[0]["simulated"])
        self.assertEqual(rows[-1], {"finished": "complete"})
        self.assertEqual(sum("error" in row for row in rows), 2)
        self.assertEqual(len(rows), 14)

    def test_invalid_routes_no_connections(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            redirect_stderr(io.StringIO()),
            patch("socket.socket", side_effect=AssertionError("no sockets")),
        ):
            path = Path(folder) / "trace.jsonl"
            for extra in (
                ["--samples", "361"],
                ["--interval", "4"],
                ["--sensor", "255"],
                ["--node", "127.255.255.255"],
                ["--universe", "32768"],
                ["--uid", SOURCE.hex()],
                ["--interface", "192.0.2.34/24"],
                ["--uid", "FFFF:00000000"],
            ):
                with self.subTest(extra=extra), self.assertRaises(SystemExit):
                    watch.main(["artnet", "--universe", "1", *BASE, *extra, "--output", str(path)])
                self.assertFalse(path.exists())

    def test_no_sensor_read_after_specialist_category(self):
        sensor = watch.Sensor(
            SimpleNamespace(
                transport="artnet",
                interface="127.0.0.1/8",
                node=IP,
                controller_uid=SOURCE.hex(),
                uid=CHILD.hex(),
                sensor=0,
                universe=1,
            )
        )
        calls = []

        def get(pid):
            calls.append(pid)
            return dict(productCategory=0x0400, sensors=2)

        with self.assertRaises(watch.Changed):
            sensor.sample(get)
        self.assertEqual(calls, [0x60])

    def test_artnet_loss_recovery_and_definition_change(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as gateway, ThreadPoolExecutor(1) as pool:
            gateway.bind((IP, 0))
            gateway.settimeout(3)

            def run():
                seen = []
                for num in range(4):
                    for pid, param, payload in EXPECTED:
                        packet, peer = gateway.recvfrom(1024)
                        self.assertEqual(packet[:10], b"Art-Net\0\0\x83")
                        self.assertEqual(packet[21:24], bytes.fromhex("01 00 23"))
                        cmd = b"\xcc" + packet[24:]
                        self.assertEqual(cmd[3:15], CHILD + SOURCE)
                        self.assertEqual(cmd[20:-2], struct.pack(">BHB", 0x20, pid, len(param)) + param)
                        self.assertNotIn(cmd[15], seen)
                        seen.append(cmd[15])
                        if num == 1 and pid == 0x201:
                            continue
                        if num == 3 and pid == 0x200:
                            payload += b" 2"
                        gateway.sendto(packet[:24] + response(cmd, payload)[1:], peer)
                        if num == 3 and pid == 0x200:
                            break

            with patch.object(rig, "PORT", gateway.getsockname()[1]):
                remote = pool.submit(run)
                rows = self.run_watch(["artnet", *BASE, "--universe", "291", "--samples", "6"], 1)
                remote.result()
            self.assertEqual(len(rows), 6)
            self.assertEqual(rows[1]["value"], 700)
            self.assertNotIn("value", rows[2])
            self.assertIn("No matching", rows[2]["error"])
            self.assertEqual(rows[3]["value"], 700)
            self.assertNotIn("definition", rows[3])
            self.assertIn("definition changed", rows[4]["error"])
            self.assertEqual(rows[5]["finished"], "target changed")

    def test_rpt_walks_only_selected_endpoint_then_detects_broker_change(self):
        def broker():
            for i in range(2):
                sender = bytes([i + 1]) * 16

                def packet(vector, body):
                    return message(pdu(b"\0\0\0\x09" + sender + pdu(struct.pack(">H", vector) + body)))

                sock, _ = server.accept()
                with sock:
                    end = time.monotonic() + 3
                    self.assertEqual(rig.exact(sock, 387, end)[-39:-17], CID + SOURCE)
                    sock.sendall(packet(2, b"\0\0\0\1" + bytes.fromhex("7ff000000003") + SOURCE))
                    self.assertEqual(rig.exact(sock, 44, end)[-2:], b"\0\6")
                    sock.sendall(packet(7, pdu(b"\0\0\0\5" + DEVICE + DEST + bytes(17))))
                    if i == 0:
                        replies = [
                            (0x900, b"", bytes.fromhex("00000009 000501")),
                            (0x90B, b"\0\5", bytes.fromhex("000500000002") + CHILD),
                            *EXPECTED,
                        ]
                        for seq, (pid, param, payload) in enumerate(replies, 1):
                            endpoint = 0 if seq <= 2 else 5
                            request = rig.acn_block(sock, end)
                            cmd = request[61:]
                            self.assertEqual(request[44:51], struct.pack(">HIB", endpoint, seq, 0))
                            self.assertEqual(cmd[3:9], DEST if seq <= 2 else CHILD)
                            self.assertEqual(cmd[20:-2], struct.pack(">BHB", 32, pid, len(param)) + param)
                            answer = pdu(b"\0\0\0\1" + pdu(cmd) + pdu(response(cmd, payload)))
                            rpt = (
                                b"\0\0\0\3"
                                + DEST
                                + struct.pack(">H", endpoint)
                                + SOURCE
                                + bytes(2)
                                + struct.pack(">IB", seq, 0)
                            )
                            sock.sendall(message(pdu(b"\0\0\0\5" + DEVICE + pdu(rpt + answer))))
                    self.assertEqual(rig.exact(sock, 46, end)[-4:], b"\0\x0e\0\0")

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server, ThreadPoolExecutor(1) as pool:
            server.bind((IP, 0))
            server.listen(1)
            server.settimeout(3)
            remote = pool.submit(broker)
            rows = self.run_watch(
                [
                    "rpt",
                    *BASE,
                    "--cid",
                    CID.hex(),
                    "--device-uid",
                    DEST.hex(),
                    "--endpoint",
                    "5",
                    "--port",
                    str(server.getsockname()[1]),
                    "--samples",
                    "4",
                ],
                1,
            )
            remote.result()
        self.assertEqual(rows[1]["route"]["deviceCid"], DEVICE.hex().upper())
        self.assertEqual(rows[1]["value"], 700)
        self.assertIn("Broker or device changed", rows[2]["error"])
        self.assertEqual(len(rows), 4)
