"""Independent ArtRdm examples, simulated commissioning and private loopback only."""

import io
import json
import socket
import struct
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import patch

from scripts import rdm_manage as manage
from scripts import rig_discovery as rig

IP = "127.0.0.2"
LOCAL = rig.interface("127.0.0.1/8")
CTRL = "7FF0:10203040"
CONTROLLER = bytes.fromhex("7FF010203040")
TARGET = bytes.fromhex("7FF1ABCDEF01")
OTHER = bytes.fromhex("7FF1ABCDEF02")
ART = b"Art-Net\0"
BASE = {
    "schema": "open-ambilight/rdm-change-1",
    "simulated": False,
    "ip": IP,
    "universe": 0x123,
    "uid": "7FF1:ABCDEF01",
    "modelId": 16,
    "softwareVersionId": 0x12345678,
    "personality": 2,
    "footprint": 8,
    "startAddress": 1,
    "label": "Profile",
    "change": {"startAddress": 257},
}


def answer(request, payload=b"", status=0):
    msg = (
        bytes((204, 1, 24 + len(payload)))
        + request[32:38]
        + request[26:32]
        + bytes((request[38], status, 0, 0, 0, request[43] + 1))
        + request[44:46]
        + bytes([len(payload)])
        + payload
    )
    return (
        ART
        + bytes.fromhex("0083 000e 01")
        + bytes(8)
        + bytes.fromhex("010023")
        + msg[1:]
        + struct.pack(">H", sum(msg) % 65536)
    )


def poll_reply(status=0, mac=b"Vendor", rdm=2):
    data = bytearray(239)
    data[:20] = ART + bytes.fromhex("0021 7f000002 3619 0102 0102")
    data[23] = rdm
    data[173:176] = bytes.fromhex("02 40 80")  # port 1 input, port 2 output
    data[183] = status
    data[191] = 3
    data[201:207] = mac
    data[211] = 4
    return bytes(data)


def table(devices=(TARGET, OTHER), port=2):
    return (
        ART
        + bytes.fromhex("0081 000e 01")
        + bytes([port])
        + bytes(6)
        + bytes.fromhex("04010023")
        + struct.pack(">HBB", len(devices), 0, len(devices))
        + b"".join(devices)
    )


class Peer:
    """The gateway responds using its own state, independently of the reviewed plan."""

    def __init__(self):
        self.label = b"Profile"
        self.start = 1
        self.other_start = 265
        self.category = 0x0102
        self.subdevices = 0
        self.outputs = [poll_reply()]
        self.tables = [table()]
        self.writes = []
        self.failure = None

    def respond(self, raw):
        if raw[8:10] == b"\x00\x20":
            return self.outputs
        if raw[8:10] == b"\x00\x80":
            return self.tables
        assert raw[:13] == ART + bytes.fromhex("0083 000e 01")
        assert raw[21:24] == b"\x01\0\x23"
        assert raw[24] == 1 and raw[25] + 25 == len(raw) and raw[46] + 49 == len(raw)
        assert (204 + sum(raw[24:-2])) & 65535 == int.from_bytes(raw[-2:], "big")
        assert raw[32:38] == CONTROLLER and raw[39:43] == b"\x01\0\0\0"
        assert raw[26:32] in (TARGET, OTHER)
        target = raw[26:32] == TARGET
        pid, value = int.from_bytes(raw[44:46], "big"), raw[47:-2]
        if raw[43] == 0x30:
            assert target and pid in (0x82, 0xF0)
            self.writes.append((pid, value))
            if self.failure == "nack":
                return [answer(raw, b"\0\x03", 2)]
            if self.failure != "stale":
                if pid == 0x82:
                    self.label = value
                else:
                    self.start = int.from_bytes(value, "big")
            return [] if self.failure == "lost" else [answer(raw)]
        assert raw[43] == 0x20 and not value
        if pid == 0x60:
            info = struct.pack(
                ">HHHIHBBHHB",
                256,
                16,
                self.category,
                0x12345678,
                8,
                2,
                3,
                self.start if target else self.other_start,
                self.subdevices,
                1,
            )
            return [answer(raw, info)]
        if pid == 0xF0 and target:
            addr = self.start + (self.failure == "split")
            return [answer(raw, struct.pack(">H", addr))]
        if pid == 0x82 and target:
            return [answer(raw, self.label)]
        raise AssertionError("Unsupported request")

    def exchange(self, sock, local, node, request, seconds):
        assert node == IP and local == LOCAL
        for reply in self.respond(request):
            yield reply, node


class Packets(unittest.TestCase):
    def test_vectors(self):
        prefix = ART + bytes.fromhex("0083 000e 01") + bytes(8) + bytes.fromhex("010023")
        for pid, value, body in [
            (0x82, "Stage", "011d 7ff1abcdef01 7ff010203040 25 01 00 0000 30 0082 05 5374616765 09a2"),
            (0xF0, 257, "011a 7ff1abcdef01 7ff010203040 25 01 00 0000 30 00f0 02 0101 0818"),
        ]:
            req = manage.packet(0x123, CONTROLLER, TARGET, 37, pid, value)
            self.assertEqual(req, prefix + bytes.fromhex(body))
            self.assertIs(manage.response(answer(req), req), True)
            for bad in (
                answer(req, b"x"),
                answer(req, b"\x00\x03", 2),
                answer(req, b"", 3),
                answer(req, b"\0\x01", 1),
            ):
                with self.assertRaises(ValueError):
                    manage.response(bad, req)
            for offset in [0, 8, 12, 21, 22, 23, 24, 25, 26, 32, 38, 39, 41, 42, 43, 44, 45, 46, 47, 48]:
                broken = bytearray(answer(req))
                broken[offset] ^= 1
                try:
                    self.assertIsNone(manage.response(bytes(broken), req), offset)
                except ValueError:
                    pass

    def test_no_generic_sets(self):
        for pid, value in [(0x60, "x"), (0xE0, 1), (0x1000, 1), (0xF0, False), (0xF0, 513), (0x82, "")]:
            with self.assertRaises(ValueError):
                manage.packet(0x123, CONTROLLER, TARGET, 37, pid, value)
        for target in (CONTROLLER, bytes(6), bytes.fromhex("1234ffffffff"), bytes.fromhex("800100000003")):
            with self.assertRaises(ValueError):
                manage.packet(0x123, CONTROLLER, target, 37, 0x82, "X")


class Offline(unittest.TestCase):
    def test_draft_and_review_offline(self):
        with (
            patch.object(socket, "socket", side_effect=AssertionError("offline")),
            tempfile.TemporaryDirectory() as folder,
        ):
            report = Path(folder) / "report.json"
            change = Path(folder) / "change.json"
            rig.main(["demo", "--output", str(report)])
            command = [
                "draft",
                str(report),
                "--uid",
                "7FF000000001",
                "--label",
                "House Left",
                "--output",
                str(change),
            ]
            manage.main(command)
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                manage.main(command)
            with redirect_stdout(io.StringIO()) as text:
                manage.main(["review", str(change)])
            proof = json.loads(text.getvalue())
            self.assertTrue(proof["draft"]["simulated"])
            self.assertEqual(proof["draft"]["change"], {"label": "House Left"})
            self.assertNotIn("confirm", proof)
            for action in ("check", "apply"):
                args = [
                    action,
                    str(change),
                    "--node",
                    "192.0.2.20",
                    "--interface",
                    "192.0.2.10/24",
                    "--controller-uid",
                    CTRL,
                ]
                if action == "apply":
                    args += ["--confirm", str(int(time.time())) + "-" + "f" * 24]
                with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    manage.main(args)
            change.write_text('{"simulated":true,"simulated":false}')
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                manage.load_json(change, 8192)

    def test_invalid_plans_never_open_sockets(self):
        changes = [
            {},
            {"startAddress": 1},
            {"startAddress": False},
            {"startAddress": 506},
            {"label": " "},
            {"label": "X" * 33},
            {"label": "x\n"},
            {"label": "☀"},
            {"label": "Profile"},
            {"label": "New", "startAddress": 20},
            {"pid": 0x1001},
        ]
        with patch.object(socket, "socket", side_effect=AssertionError("offline")):
            for delta in [
                {"ip": "224.0.0.20"},
                {"ip": "127.255.255.255"},
                {"uid": "1234:FFFFFFFF"},
                {"label": 0},
                {"simulated": 0},
                {"other": 1},
                {"personality": True},
                {"footprint": 0},
                {"softwareVersionId": -1},
                {"universe": 32768},
                {"uid": CTRL},
                *[{"change": c} for c in changes],
            ]:
                with self.subTest(delta=delta), self.assertRaises(ValueError):
                    manage.commission({**BASE, **delta}, LOCAL, IP, CTRL)
            for token in [
                None,
                "false",
                str(int(time.time()) - 301) + "-" + "0" * 16 + "-" + "0" * 24,
                str(int(time.time()) + 300) + "-" + "f" * 16 + "-" + "f" * 24,
            ]:
                with self.assertRaises(ValueError):
                    manage.commission(BASE, LOCAL, IP, CTRL, apply=True, confirm=token)

    def test_offline_slot_conflict(self):
        inventory = rig.demo()
        first, other = inventory["fixtures"]
        other.update(universe=0, startAddress=150)
        with self.assertRaisesRegex(ValueError, "Slot 150"):
            manage.draft(inventory, first["uid"], {"startAddress": 86})
        self.assertEqual(
            manage.draft(inventory, first["uid"], {"startAddress": 85})["change"]["startAddress"], 85
        )
        other["uid"] = first["uid"].lower()
        with self.assertRaisesRegex(ValueError, "unique"):
            manage.draft(inventory, first["uid"], {"startAddress": 85})


class Commissioning(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(Path, "home", return_value=self.home))
        self.peer = Peer()
        self.enterContext(patch.object(rig, "exchange", self.peer.exchange))
        self.enterContext(patch.object(socket, "socket"))

    def commission(self, plan=BASE, confirm=None):
        return manage.commission(plan, LOCAL, IP, CTRL, apply=confirm is not None, confirm=confirm)

    def test_explicit_change_then_replay_refused(self):
        before = self.commission()
        self.assertFalse(self.peer.writes)
        self.assertEqual(before["route"]["port"], 2)
        result = self.commission(confirm=before["confirm"])
        self.assertTrue(result["acknowledged"])
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["before"]["startAddress"], 1)
        self.assertEqual(result["after"]["startAddress"], 257)
        self.assertEqual(self.peer.writes, [(0xF0, b"\x01\x01")])
        with self.assertRaisesRegex(ValueError, "has changed"):
            self.commission(confirm=before["confirm"])
        self.assertEqual(len(self.peer.writes), 1)

    def test_identity_drift_and_changed_routes(self):
        token = self.commission()["confirm"]
        for key, value in [
            ("category", 0x0301),
            ("subdevices", 1),
            ("start", 7),
            ("label", b"Unrelated"),
            ("other_start", 264),
            ("other_start", 300),
            ("failure", "split"),
            ("outputs", [poll_reply(mac=b"Change")]),
            ("outputs", [poll_reply(), poll_reply(mac=b"Second")]),
            ("outputs", [poll_reply(rdm=0)]),
            *[("outputs", [poll_reply(status=s)]) for s in (1, 4, 8, 128)],
            ("tables", [table(port=1)]),
            ("tables", [table([TARGET])]),
            ("tables", [table([OTHER])]),
            ("tables", [table([TARGET, CONTROLLER])]),
            ("tables", [table([TARGET, TARGET])]),
            ("tables", [table()[:-6]]),
        ]:
            with self.subTest(key=key), patch.object(self.peer, key, value), self.assertRaises(ValueError):
                self.commission(confirm=token)
        with self.assertRaises(ValueError):
            self.commission({**BASE, "change": {"startAddress": 120}}, token)
        self.assertFalse(self.peer.writes)

    def test_never_retry_an_unconfirmed_set(self):
        for failure in ("stale", "lost", "nack"):
            self.peer.start = 1
            self.peer.writes.clear()
            self.peer.failure = failure
            token = self.commission()["confirm"]
            result = self.commission(confirm=token)
            self.assertEqual(result["status"], "unverified")
            self.assertEqual(result["acknowledged"], failure == "stale")
            self.peer.start = 1
            with self.assertRaisesRegex(ValueError, "already consumed"):
                self.commission(confirm=token)
            self.assertEqual(len(self.peer.writes), 1)

    def test_simultaneous_apply_consumes_one_token_once(self):
        token = self.commission()["confirm"]

        def reserve(_):
            try:
                manage.consume(token)
                return True
            except ValueError as exc:
                self.assertIn("already consumed", str(exc))
                return False

        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(sum(pool.map(reserve, range(8))), 1)
        self.assertNotEqual(self.commission()["confirm"], token)

    def test_unavailable_storage_never_sends_set(self):
        token = self.commission()["confirm"]
        with (
            patch.object(manage.os, "fsync", side_effect=OSError("disk full")),
            self.assertRaisesRegex(ValueError, "storage"),
        ):
            self.commission(confirm=token)
        self.assertFalse(self.peer.writes)

    def test_cli_nonzero_exit_and_receipt_when_ack_lost(self):
        self.peer.failure = "lost"
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "edit.json"
            source.write_text(json.dumps(BASE))
            command = [str(source), "--node", IP, "--controller-uid", CTRL, "--interface", str(LOCAL)]
            with redirect_stdout(io.StringIO()) as out:
                self.assertEqual(manage.main(["check", *command]), 0)
            with redirect_stdout(io.StringIO()) as after:
                self.assertEqual(
                    manage.main(["apply", *command, "--confirm", json.loads(out.getvalue())["confirm"]]), 3
                )
            self.assertEqual(json.loads(after.getvalue())["status"], "unverified")
            self.assertEqual(self.peer.start, 257)


class Loopback(unittest.TestCase):
    def test_private_udp_label_roundtrip(self):
        self.enterContext(
            patch.object(Path, "home", return_value=Path(self.enterContext(tempfile.TemporaryDirectory())))
        )
        peer = Peer()
        plan = {**BASE, "change": {"label": "Stage Right"}}
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as gateway:
            gateway.bind((IP, 0))
            port = gateway.getsockname()[1]
            gateway.settimeout(3)

            def serve():
                # Two rounds of ArtPoll, ToD and three GETs, then SET and three readbacks.
                for _ in range(14):
                    raw, addr = gateway.recvfrom(1024)
                    self.assertEqual(addr, ("127.0.0.1", port))
                    for response in peer.respond(raw):
                        gateway.sendto(response, addr)

            real_exchange = rig.exchange

            def quick(sock, local, node, request, seconds):
                self.assertEqual(node, IP)
                self.assertEqual(str(local.ip), "127.0.0.1")
                yield from real_exchange(sock, local, node, request, min(seconds, 0.25))

            with (
                ThreadPoolExecutor(1) as thread,
                patch.object(rig, "PORT", port),
                patch.object(rig, "exchange", quick),
            ):
                run = thread.submit(serve)
                before = manage.commission(plan, LOCAL, IP, CTRL)
                after = manage.commission(plan, LOCAL, IP, CTRL, apply=True, confirm=before["confirm"])
                run.result()
            self.assertEqual(after["status"], "verified")
            self.assertEqual(after["after"]["label"], "Stage Right")
            self.assertEqual(peer.writes, [(0x82, b"Stage Right")])


if __name__ == "__main__":
    unittest.main()
