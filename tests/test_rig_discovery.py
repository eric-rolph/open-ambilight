"""Independent wire fixtures and loopback only. No multicast, subnet or fixture tests."""

import hashlib
import io
import json
import socket
import struct
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from scripts import rig_discovery as r

IP = "127.0.0.2"
LOCAL = r.interface("127.0.0.1/8")
CID = bytes.fromhex("11223344556647778899aabbccddeeff")
BROKER = bytes.fromhex("11223344556647778899aabbccddee00")
UID = bytes.fromhex("7ff010203040")
FIX = bytes.fromhex("7ff1abcdef01")
ART = b"Art-Net\0"
INFO = bytes.fromhex("0100 0010 0102 12345678 0041 02 03 0001 0004 01")


def poll_reply():
    data = bytearray(239)
    data[:20] = ART + bytes.fromhex("0021 7f000002 3619 0102 0102")
    data[23] = 2
    data[44:48] = b"Rack"
    data[108:113] = b"#0001"
    data[173] = 4
    data[174:178] = bytes.fromhex("80 c0 40 81")
    data[182:186] = bytes.fromhex("8c 01 80 80")
    data[190:194] = bytes.fromhex("03 04 05 06")
    data[211] = 2
    data[214] = 128
    return bytes(data)


def table(*uids, total=None, block=0, bind=1, command=0):
    preamble = ART + bytes.fromhex("0081 000e 0102") + bytes(6)
    return (
        preamble
        + bytes([bind, 1, command, 0x23])
        + struct.pack(">HBB", len(uids) if total is None else total, block, len(uids))
        + b"".join(uids)
    )


def response(payload, tx=37, pid=0x60, status=0):
    msg = (
        bytes([204, 1, 24 + len(payload)])
        + UID
        + FIX
        + bytes([tx, status, 0, 0, 0, 33])
        + struct.pack(">HB", pid, len(payload))
        + payload
    )
    return (
        ART
        + bytes.fromhex("0083 000e 0100 0000000000 0304 01 00 23")
        + msg[1:]
        + (sum(msg) % 65536).to_bytes(2, "big")
    )


def decode(raw, tx=37, pid=0x60):
    return r.get_reply(raw, 0x123, UID, FIX, tx, pid)


class Packets(unittest.TestCase):
    def test_artpoll_targeted_and_broadcast(self):
        self.assertEqual(r.poll(), ART + bytes.fromhex("0020 000e") + bytes(10))
        self.assertEqual(r.poll(True), ART + bytes.fromhex("0020 000e 2000 7fff 0000 0000 0000"))
        self.assertEqual(r.poll(universe=0x123), ART + bytes.fromhex("0020 000e 2000 0123 0123 0000 0000"))

    def test_poll_feedback(self):
        node = r.poll_reply(poll_reply(), IP)
        self.assertEqual((node["name"], node["report"], node["bind"]), ("Rack", "#0001", 2))
        self.assertEqual(
            node["ports"],
            [
                {
                    "address": 0x123,
                    "transmitting": True,
                    "merging": True,
                    "short": True,
                    "sacn": False,
                    "rdm": True,
                },
                {
                    "address": 0x124,
                    "transmitting": False,
                    "merging": False,
                    "short": False,
                    "sacn": True,
                    "rdm": False,
                },
            ],
        )
        self.assertEqual(r.poll_reply(poll_reply()[:207], IP)["bind"], 1)
        for raw, source in (
            (poll_reply()[:206], IP),
            (poll_reply(), "127.0.0.9"),
            (poll_reply()[:173] + b"\x05" + poll_reply()[174:], IP),
        ):
            with self.assertRaises(ValueError):
                r.poll_reply(raw, source)

    def test_tod_request_and_blocks(self):
        self.assertEqual(
            r.tod_request(0x123),
            ART + bytes.fromhex("0080 000e") + bytes(9) + bytes.fromhex("01000123") + bytes(31),
        )
        uids = [b"\x7f\xf3" + n.to_bytes(4, "big") for n in range(201)]
        parts = [table(*uids[:200], total=201), table(uids[200], block=1, total=201)]
        out = r.report()
        self.assertEqual(r.read_table([parts[1], *parts], 0x123, out), uids)
        self.assertEqual(r.read_table([table()], 0x123, out), [])
        self.assertFalse(out["warnings"])
        for packets in [
            parts[:1],
            parts[1:],
            [table(FIX, FIX)],
            [table(FIX, command=255)],
            [table(FIX), table(UID)],
            [table(FIX), table(FIX, bind=2)],
            [table(*uids)],
            [table(bytes(6))],
            [table(FIX)[:-1]],
            [b""],
            [table(b"\xff" * 6)],
        ]:
            out = r.report()
            self.assertEqual(r.read_table(packets, 0x123, out), [])
            self.assertTrue(out["warnings"])

    def test_get_vectors_and_response(self):
        self.assertEqual(
            r.get_request(0x123, UID, FIX, 37, 0x60),
            ART
            + bytes.fromhex(
                "0083 000e 01 0000000000000000 010023 0118 7ff1abcdef01 7ff010203040 25 01 00 0000 20 0060 00 0772"
            ),
        )
        self.assertEqual(
            decode(response(INFO)),
            {
                "startAddress": 1,
                "footprint": 65,
                "personality": 2,
                "personalityCount": 3,
                "modelId": 16,
                "productCategory": 258,
                "softwareVersionId": 0x12345678,
                "subDevices": 4,
                "sensors": 1,
            },
        )
        self.assertEqual(decode(response(b"Vendor\0", pid=129), pid=129), {"manufacturer": "Vendor"})
        self.assertNotIn(
            "startAddress", decode(response(INFO[:10] + bytes.fromhex("0000 0000 ffff 0000 00")))
        )
        for args in [(0x123, UID, UID, 37, 0x60), (0x123, UID, FIX, 37, 0x90), (32768, UID, FIX, 37, 0x60)]:
            with self.assertRaises(ValueError):
                r.get_request(*args)

    def test_advertised_service_counters_and_malformed_pid_lists(self):
        for pid, data in [(80, b"\x01"), (80, b"\0\1" * 2), (80, bytes(2050)),
                          (0x400, b"\0"), (0x405, bytes(5))]:
            with self.assertRaises(ValueError):
                r.decode_get(pid, b"", data)
        with self.assertRaises(ValueError):
            r.rdm_get(UID, FIX, 37, 0x400, b"\x01")
        for pid, name in [(0x400, "deviceHours"), (0x401, "lampHours"),
                          (0x402, "lampStrikes"), (0x405, "powerCycles")]:
            self.assertEqual(r.decode_get(pid, b"", b"\xff" * 4), {name: 0xffffffff})

    def test_reject_corruption_misrouting_and_unsupported_responses(self):
        raw = response(INFO)
        for position in range(len(raw)):
            data = bytearray(raw)
            data[position] ^= 1
            if position in range(13, 21) or position in (
                10,
                11,
            ):  # Art-Net spare, queue depth or newer version
                continue
            try:
                self.assertIsNone(decode(data), position)
            except ValueError:
                pass
        for packet in (
            response(INFO[:-1]),
            response(INFO[:14] + b"\x02\x00" + INFO[16:]),
            response(b"\x00\x03", status=2),
            response(INFO, status=1),
            response(INFO, status=3),
        ):
            with self.assertRaises(ValueError):
                decode(packet)

    def test_uid_overlap_warning(self):
        out = r.report()
        out["fixtures"] = [
            {"uid": k, "ip": IP, "universe": 1, "startAddress": x, "footprint": 65}
            for k, x in (("one", 1), ("two", 65))
        ]
        r.check_ports(out)
        self.assertIn("slot 65", out["warnings"][0])
        for uid in ["1234:FFFFFFFF", "FFFF:00000000", "000000000000", "x", "ABCDEFGHIJKL"]:
            with self.assertRaises(ValueError):
                r.parse_uid(uid)

    def test_cli_offline_and_target_scope(self):
        with (
            patch.object(socket, "socket", side_effect=AssertionError("no sockets")),
            redirect_stderr(io.StringIO()),
        ):
            with tempfile.TemporaryDirectory() as temp:
                path = Path(temp) / "report.json"
                r.main(["demo", "--output", str(path)])
                with self.assertRaises(SystemExit):
                    r.main(["demo", "--output", str(path)])
                out = json.loads(path.read_text())
                self.assertTrue(out["simulated"])
                self.assertEqual(out["schema"], "open-ambilight/discovery-1")
                self.assertEqual(out["fixtures"][0]["footprint"], 65)
            for args in [
                ["artnet"],
                ["rdm", "--node", "127.0.0.2", "--universe", "-1"],
                [
                    "clients",
                    "--node",
                    "127.0.0.2",
                    "--controller-uid",
                    "7ff0:00000002",
                    "--cid",
                    "bad",
                    "--port",
                    "90",
                ],
            ]:
                with self.assertRaises(SystemExit):
                    r.main(args + ["--interface", "127.0.0.1/8"])
            for node in [
                "127.0.0.1",
                "127.255.255.255",
                "127.0.0.0",
                "192.0.2.3",
                "255.255.255.255",
                "224.0.0.251",
            ]:
                with self.assertRaises(ValueError):
                    r.peer(LOCAL, node)

    def test_sensor_bounds_and_incomplete_reads(self):
        for pid, value in [(512, b"\xff"), (513, b""), (0x0202, b"\0"), (0x090B, b"\0\0"), (0x0900, b"\0")]:
            with self.assertRaises(ValueError):
                r.rdm_get(UID, FIX, 45, pid, value)
        for pid, data in [
            (512, bytes(12)),
            (513, bytes(8)),
            (512, bytes(12) + b"\x04"),
            (513, b"\1" + bytes(8)),
        ]:
            with self.assertRaises(ValueError):
                r.decode_get(pid, b"\0", data)
        values = r.decode_get(512, b"\0", bytes.fromhex("00000100 8000 7fff 8000 7fff 00"))
        for key in ("min", "max", "normalMin", "normalMax"):
            self.assertIsNone(values[key])
        out = r.report()
        row = {"uid": "test"}

        def get(pid, param=b""):
            if pid == r.DEVICE_INFO:
                return {"sensors": 3}
            if pid == 513:
                raise ValueError("NACK")
            return {}

        r.read_feedback(row, get, 1, out)
        self.assertFalse(row["readings"])
        self.assertIn("first 1", out["warnings"][0])
        self.assertIn("NACK", out["warnings"][1])

    def test_sensor_page(self):
        row, out = {"uid": "test"}, r.report()

        def get(pid, param=b""):
            if pid == r.DEVICE_INFO:
                return {"sensors": 255}
            if pid == r.SENSOR_DEFINITION:
                return {"recordSupport": 0, "number": param[0], "normalMin": None, "normalMax": None}
            if pid == r.SENSOR_VALUE:
                return (param[0], 0, 0, 0)
            return {}

        r.read_feedback(row, get, 8, out, sensor_first=253)
        self.assertEqual([s["value"] for s in row["readings"]], [253, 254])

    def test_active_personality_and_software_labels(self):
        row, out = {"uid": "test"}, r.report()

        def get(pid, param=b""):
            payload = {96: INFO, 192: b"1.17", 225: b"\2\0\x2aStandard"}.get(pid, b"")
            packet = r.get_request(0x123, UID, FIX, 37, pid, param)
            self.assertEqual(packet[43:-2], struct.pack(">BHB", 32, pid, len(param)) + param)
            return r.get_reply(response(payload, pid=pid), 0x123, UID, FIX, 37, pid, param)

        r.read_feedback(row, get, 0, out, mode_details=True)
        self.assertEqual(
            (row["softwareLabel"], row["personalityLabel"], row["personalitySlots"]), ("1.17", "Standard", 42)
        )
        self.assertIn("footprints disagree", out["warnings"][0])
        with self.assertRaises(ValueError):
            get(225, b"\1")

    def test_endpoint_structure(self):
        for bad in [
            bytes(3),
            bytes(7),
            bytes(4) + bytes.fromhex("fa0001"),
            bytes(4) + bytes.fromhex("000101") * 2,
        ]:
            with self.assertRaises(ValueError):
                r.decode_get(0x900, b"", bad)
        for bad in [bytes(6), b"\0\1" + bytes(4) + FIX * 2, b"\0\1" + bytes(5)]:
            with self.assertRaises(ValueError):
                r.decode_get(0x90B, b"\0\1", bad)

    def test_rpt_request_envelope_matches_published_etc_vector(self):
        # SHA-256 of ETCLabs/RDMnet tests/data/messages/rdm_get_command.data.txt.
        # The reference encapsulates a DMX address read, outside our CLI allowlist.
        cmd = bytes.fromhex("cc0118 123456789abc cba987654321 00000000002000f0000723")
        request = r.rpt_request(
            bytes.fromhex("b77539003c75446d93959dbdf0153eeb"),
            cmd[9:15],
            bytes.fromhex("12345678aaaa"),
            4,
            0x12345678,
            cmd,
        )
        self.assertEqual(
            hashlib.sha256(request).hexdigest(),
            "8f15dfa6bf5cb08eb739b60c45c237825b6d96f68a31fbeb65cd951e722ea08b",
        )

    def test_endpoint_detail_get_responses(self):
        endpoint = b"\0\x12"
        for pid, data, expected in (
            (0x903, b"\0\0", {"dmxUniverse": 0}),
            (0x903, b"\xff\xff", {"dmxUniverse": 65535}),
            (0x903, b"\xf9\xff", {"dmxUniverse": 63999}),
            (0x904, b"\x02", {"endpointMode": "output"}),
            (0x905, b"A" * 32, {"endpointLabel": "A" * 32}),
            (0x906, b"\0", {"rdmEnabled": False}),
            (0x907, b"\xff\xff\x04", {"deviceCount": None, "discoveryState": "idle"}),
            (0x907, b"\0\0\0", {"deviceCount": 0, "discoveryState": "incomplete"}),
        ):
            self.assertEqual(r.decode_get(pid, endpoint, endpoint + data), expected)
            self.assertEqual(r.rdm_get(UID, FIX, 2, pid, endpoint)[24:-2], endpoint)
            for wrong in (b"\0\0", b"\xff\xff"):
                with self.assertRaises(ValueError):
                    r.decode_get(pid, wrong, endpoint + data)
                with self.assertRaises(ValueError):
                    r.rdm_get(UID, FIX, 2, pid, wrong)
        for pid, bad in [
            (0x903, b"\xfa\0"),
            (0x904, b"\x03"),
            (0x905, b"A" * 33),
            (0x906, b"\2"),
            (0x907, b"\0\1\0"),
            (0x907, b"\0\1\3"),
            (0x907, b"\xfa\0\4"),
        ]:
            with self.assertRaises(ValueError):
                r.decode_get(pid, endpoint, endpoint + bad)


class Loopback(unittest.TestCase):
    def test_end_to_end_artnet_and_rdm(self):
        # Use ephemeral ports and actual loopback datagrams for both endpoints.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as gateway, ThreadPoolExecutor(1) as pool:
            gateway.bind((IP, 0))
            gateway.settimeout(3)
            original = r.exchange

            def quick(sock, local, to, request, seconds):
                return original(sock, local, to, request, 0.25 if seconds == 3 else seconds)

            def emit():
                request, client = gateway.recvfrom(1024)
                self.assertEqual(request[8:10], b"\0 ")
                gateway.sendto(poll_reply(), client)
                request, client = gateway.recvfrom(1024)
                self.assertEqual(request[8:10], b"\0\x80")
                gateway.sendto(table(FIX), client)
                for pid, data in (
                    (96, INFO),
                    (128, b"Profile"),
                    (129, b"Vendor"),
                    (130, b"Stage right"),
                    (80, bytes.fromhex("0405 0400 8080")),
                    (1024, bytes.fromhex("00010000")),
                    (1029, bytes(4)),
                    (512, bytes.fromhex("00000101 fe70 04e2 0000 02bc 02") + b"LED engine"),
                    (513, bytes.fromhex("00 ffff fffe 002b 0000")),
                ):
                    request, client = gateway.recvfrom(1024)
                    self.assertEqual(request[8:10], b"\0\x83")
                    param = b"\0" if pid in (512, 513) else b""
                    self.assertEqual(request[43:-2], struct.pack(">BHB", 32, pid, len(param)) + param)
                    self.assertEqual(int.from_bytes(request[-2:], "big"), 204 + sum(request[24:-2]))
                    tx = request[38]
                    gateway.sendto(response(data, tx ^ 1, pid), client)
                    gateway.sendto(response(data, tx, pid), client)

            with patch.object(r, "PORT", gateway.getsockname()[1]), patch.object(r, "exchange", quick):
                base = ["--interface", "127.0.0.1/8", "--node", IP, "--universe", "291"]
                remote = pool.submit(emit)
                with redirect_stdout(io.StringIO()) as out:
                    r.main(["artnet", *base])
                self.assertEqual(json.loads(out.getvalue())["nodes"][0]["ip"], IP)
                with redirect_stdout(io.StringIO()) as out:
                    r.main(["rdm", *base, "--controller-uid", r.uid_text(UID), "--sensor-limit", "2", "--service"])
                remote.result()
                inv = json.loads(out.getvalue())
                self.assertIn("outside device-reported normal", inv["warnings"][0])
                sample = inv["fixtures"][0]["readings"][0]
                self.assertEqual((sample["number"], sample["value"], sample["lowest"]), (0, -1, -2))
                self.assertNotIn("recorded", sample)
                self.assertFalse(inv["simulated"])
                f = inv["fixtures"][0]
                self.assertEqual(f["supportedParameters"], [1024, 1029, 0x8080])
                self.assertEqual(f["deviceHours"], 65536)
                self.assertEqual(f["powerCycles"], 0)
                self.assertNotIn("lampHours", f)
                self.assertEqual(
                    (f["model"], f["manufacturer"], f["label"], f["startAddress"]),
                    ("Profile", "Vendor", "Stage right", 1),
                )

    def test_fragmented_tcp_rdmnet(self):
        self.rpt_session(False)

    def test_rpt_end_to_end_feedback(self):
        self.rpt_session(True)

    def test_rpt_refuses_non_device(self):
        self.rpt_session(True, controller=True)

    def test_rpt_exact_endpoint(self):
        self.rpt_session(True, exact=True)

    def rpt_session(self, feedback, controller=False, exact=False):
        device_cid = bytes.fromhex("3210" * 8)
        child = bytes.fromhex("7ff1abcdef12")

        def pdu(body):
            return struct.pack(">BH", 240, len(body) + 3) + body

        def notify(seq, endpoint, cmd, fragments):
            messages = [pdu(cmd)]
            for i, payload in enumerate(fragments):
                status = 3 if i < len(fragments) - 1 else 0
                ans = bytes([204, 1, 24 + len(payload)]) + UID + cmd[3:9] + bytes([seq, status, 0, 0, 0, 33])
                ans += cmd[21:23] + bytes([len(payload)]) + payload
                messages.append(pdu(ans + struct.pack(">H", sum(ans))))
            encoded = pdu(b"\0\0\0\x01" + b"".join(messages))
            response = (
                b"\0\0\0\3" + FIX + struct.pack(">H", endpoint) + UID + bytes(2) + struct.pack(">IB", seq, 0)
            )
            data = pdu(b"\0\0\0\5" + device_cid + pdu(response + encoded))
            return b"ASC-E1.17\0\0\0" + struct.pack(">I", len(data)) + data

        def respond(sock, end):
            replies = [
                (96, b"", INFO),
                (128, b"", b"Profile"),
                (129, b"", b"Vendor"),
                (130, b"", b"Stage right"),
                (80, b"", bytes.fromhex("0401")),
                (1025, b"", bytes.fromhex("00000020")),
                (512, b"\0", bytes.fromhex("00000101 fe70 04e2 0000 02bc 01") + b"LED engine"),
                (513, b"\0", bytes.fromhex("00 0190 0000 0000 0112")),
                (0x900, b"", bytes.fromhex("00000009 001201 010000")),
                (0x903, b"\0\x12", bytes.fromhex("0012 0000")),
                (0x904, b"\0\x12", bytes.fromhex("0012 02")),
                (0x906, b"\0\x12", bytes.fromhex("0012 01")),
                (0x907, b"\0\x12", bytes.fromhex("0012 0002 04")),
                (0x905, b"\0\x12", b"\0\x12Deck"),
                (0x90B, b"\0\x12", (bytes.fromhex("0012 00000004") + child, bytes.fromhex("7ff1abcdef13"))),
                (96, b"", INFO[:-1] + b"\0"),
                (128, b"", b"Wash"),
                (129, b"", b"Vendor"),
                (130, b"", b"Downstage"),
                (80, b"", bytes.fromhex("0402")),
                (1026, b"", bytes.fromhex("00000003")),
            ]
            for seq, (pid, param, payload) in enumerate(replies, 1):
                endpoint, dest = (0, FIX) if seq <= 15 else (18, child)
                heading = r.exact(sock, 16, end)
                request = r.exact(sock, int.from_bytes(heading[12:], "big"), end)
                self.assertEqual(request[3:23], b"\0\0\0\5" + CID)
                self.assertEqual(
                    request[26:51], b"\0\0\0\1" + UID + bytes(2) + FIX + struct.pack(">HIB", endpoint, seq, 0)
                )
                cmd = request[61:]
                self.assertEqual(cmd[3:15], dest + UID)
                self.assertEqual(
                    cmd[15:-2], bytes([seq, 1, 0, 0, 0, 32]) + struct.pack(">HB", pid, len(param)) + param
                )
                self.assertEqual(int.from_bytes(cmd[-2:], "big"), sum(cmd[:-2]))
                frags = payload if isinstance(payload, tuple) else (payload,)
                packet = notify(seq, endpoint, cmd, frags)
                if seq == 1:
                    stale = notify(0, endpoint, cmd, frags)
                    sock.sendall(stale)
                    for i in (7, 51, 72, -3):
                        corrupt = bytearray(packet[16:])
                        corrupt[i] ^= 1
                        with self.assertRaises(ValueError):
                            r.rpt_response(corrupt, BROKER, device_cid, FIX, endpoint, seq, cmd)
                sock.sendall(packet[:50])
                sock.sendall(packet[50:])

        def packet(vector, body):
            # Independent short-form fixture with fixed full-header fields.
            return (
                b"ASC-E1.17\0\0\0"
                + struct.pack(">IBHI", 28 + len(body), 240, 28 + len(body), 9)
                + BROKER
                + struct.pack(">BHH", 240, 5 + len(body), vector)
                + body
            )

        def broker():
            sock, client = server.accept()
            with sock:
                sock.settimeout(3)
                end = time.monotonic() + 4
                self.assertEqual(client[0], "127.0.0.1")
                request = r.exact(sock, 387, end)
                self.assertEqual(request[39:51], b"\xf0\x01\x5c\x00\x01default")
                self.assertEqual(request[-46:], b"\xf0\0\x2e\0\0\0\x05" + CID + UID + b"\x01" + bytes(16))
                reply = packet(2, b"\0\0\0\x01" + bytes.fromhex("123400000010") + UID)
                for data in (reply[:3], reply[3:18], reply[18:]):
                    sock.sendall(data)
                self.assertEqual(r.exact(sock, 44, end)[-5:], b"\xf0\0\x05\0\x06")
                entry = b"\xf0\0\x2e\0\0\0\x05" + device_cid + FIX + bytes([int(controller)]) + bytes(16)
                sock.sendall(packet(15, b"") + packet(7, request[-46:] + entry))
                if feedback and not controller:
                    respond(sock, end)
                self.assertEqual(r.exact(sock, 46, end)[-7:], b"\xf0\0\x07\0\x0e\0\0")

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server, ThreadPoolExecutor(1) as pool:
            server.bind((IP, 0))
            server.settimeout(3)
            server.listen(1)
            remote = pool.submit(broker)
            extra = (
                [
                    "--device-uid",
                    FIX.hex(),
                    "--service",
                    "--sensor-limit",
                    "1",
                    "--endpoint" if exact else "--endpoint-limit",
                    "18" if exact else "1",
                    "--endpoint-details",
                    "--responder-limit",
                    "1",
                ]
                if feedback
                else []
            )
            with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:

                def run():
                    r.main(
                        [
                            "clients",
                            *extra,
                            "--node",
                            IP,
                            "--interface",
                            "127.0.0.1/8",
                            "--port",
                            str(server.getsockname()[1]),
                            "--cid",
                            CID.hex(),
                            "--controller-uid",
                            UID.hex(),
                        ]
                    )

                if controller:
                    with self.assertRaises(SystemExit):
                        run()
                    self.assertIn("unique RPT device", err.getvalue())
                    remote.result()
                    return
                run()
            remote.result()
            inv = json.loads(out.getvalue())["brokers"][0]
            if feedback:
                row = inv["clients"][0]
                self.assertEqual(row["readings"][0]["recorded"], 274)
                self.assertEqual(row["lampHours"], 32)
                self.assertEqual(row["endpoints"][0]["responders"][0]["lampStrikes"], 3)
                self.assertNotIn("lowest", row["readings"][0])
                self.assertEqual(row["endpointChange"], 9)
                port = row["endpoints"][0]
                self.assertEqual(port["type"], "physical")
                self.assertEqual(port["endpointLabel"], "Deck")
                self.assertEqual(port["endpointMode"], "output")
                self.assertEqual(port["dmxUniverse"], 0)
                self.assertTrue(port["rdmEnabled"])
                self.assertEqual(port["discoveryState"], "idle")
                self.assertEqual(port["deviceCount"], 2)
                self.assertEqual(port["responderChange"], 4)
                self.assertEqual(port["responders"][0]["model"], "Wash")
                self.assertEqual(port["responders"][1], {"uid": "7FF1:ABCDEF13"})
                self.assertNotIn("responders", row["endpoints"][1])
                self.assertEqual(len(json.loads(out.getvalue())["warnings"]), 1 if exact else 2)
                return
            self.assertEqual(inv["cid"], BROKER.hex().upper())
            self.assertEqual(
                inv["clients"],
                [{"cid": "3210" * 8, "uid": r.uid_text(FIX), "role": "device", "bindingCid": "0" * 32}],
            )


class Brokers(unittest.TestCase):
    def test_dns_sd_scopes(self):
        txt = {
            b"txtvers": b"1",
            b"E133Vers": b"1",
            b"e133scope": b"Rocks",
            b"CID": CID.hex().encode(),
            b"UID": UID.hex().encode(),
        }
        info = SimpleNamespace(
            properties=txt,
            name="Desk." + r.SERVICE,
            server="test.local.",
            port=8800,
            parsed_addresses=lambda: [IP, "::1"],
        )
        self.assertIsNone(r.broker_record(info, "default"))
        row = r.broker_record(info, "Rocks")
        self.assertEqual((row["uid"], row["addresses"], row["host"]), (r.uid_text(UID), [IP], "test.local"))
        for key in txt:
            with patch.dict(txt, {key: b""}), self.assertRaises(ValueError):
                r.broker_record(info, None)

    def test_offline_service_browser(self):
        try:
            import zeroconf
        except ImportError:
            self.skipTest("optional zeroconf package unavailable")
        info = zeroconf.ServiceInfo(
            r.SERVICE,
            "Desk." + r.SERVICE,
            port=8800,
            server="desk.local.",
            parsed_addresses=[IP],
            properties={
                "TxtVers": "1",
                "E133Vers": "1",
                "E133Scope": "default",
                "CID": CID.hex(),
                "UID": UID.hex(),
            },
        )

        def launch(zc, kind, listener):
            listener.add_service(zc, kind, "Temp." + kind)
            listener.remove_service(zc, kind, "Temp." + kind)
            listener.add_service(zc, kind, "Desk." + kind)
            return SimpleNamespace(cancel=lambda: None)

        with (
            patch.object(zeroconf, "Zeroconf") as fake,
            patch.object(zeroconf, "ServiceBrowser", launch),
            patch.object(time, "sleep"),
        ):
            fake.return_value.__enter__.return_value.get_service_info.return_value = info
            out = r.report()
            r.read_brokers(LOCAL, "default", out)
            self.assertEqual(out["brokers"][0]["name"], "Desk")
            fake.assert_called_once_with(interfaces=["127.0.0.1"], ip_version=zeroconf.IPVersion.V4Only)

    def test_reference_packet_and_broker_rejections(self):
        # Digest of ETCLabs/RDMnet tests/data/messages/fetch_client_list.data.txt
        sender = bytes.fromhex("15dbe4a56b7041558599bc5bd378793f")
        packet = r.broker_packet(sender, 6)
        self.assertEqual(
            hashlib.sha256(packet).hexdigest(),
            "4fb53b05fe68ab0c038b80943160f06e1903cdc22e71f9b5adb8c928befae74f",
        )
        for invalid in (packet[:-1], bytes(16), r.broker_packet(sender, 4), packet[:16] + bytes(28)):
            fake = SimpleNamespace(recv=io.BytesIO(invalid).read, settimeout=lambda _: None)
            with self.assertRaises(ValueError):
                r.receive_broker(fake, time.monotonic() + 1, 6)
        entry = r.client_connect(CID, UID, "default")[-46:]
        for invalid in (entry[:-1], entry + entry, bytes(46)):
            with self.assertRaises(ValueError):
                r.client_list(invalid, CID)
        with self.assertRaises(ValueError):
            r.client_connect(CID, bytes.fromhex("8FF000000000"), "default")
