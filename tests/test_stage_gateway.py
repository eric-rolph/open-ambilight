"""Offline paired capture checks. One test uses two real, loopback-only UDP endpoints."""

from contextlib import closing, redirect_stderr, redirect_stdout
from copy import deepcopy
import io
import json
from pathlib import Path
import shutil
import socket
import struct
from tempfile import TemporaryDirectory
import time
import unittest

import bridge
from scripts import check_stage_gateway as gateway

HOST = "127.0.0.1"
ART = dict(protocol="artnet", ip=HOST, first=1, last=1, start=0)
SACN = dict(protocol="sacn", ip=HOST, first=1, last=1, start=101)
PLAN = dict(version=1, routes=[ART, SACN])


def packet(port, payload, dest=HOST):
    frame = bytearray(28) + payload
    struct.pack_into(">BBH", frame, 0, 0x45, 0, len(frame))
    frame[8:10] = b"\x40\x11"
    frame[12:20] = socket.inet_aton(HOST) + socket.inet_aton(dest)
    struct.pack_into(">HHH", frame, 20, port, port, 8 + len(payload))
    return frame


def pcap(frames):
    raw = bytearray(struct.pack("<IHHIIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 101))
    for micros, frame in frames:
        raw += struct.pack("<IIII", *divmod(micros, 1000000), len(frame), len(frame)) + frame
    return raw


def pcapng(frames):
    def block(tag, body):
        body += bytes(-len(body) % 4)
        size = 12 + len(body)
        return struct.pack("<II", tag, size) + body + struct.pack("<I", size)

    raw = block(0x0A0D0D0A, struct.pack("<IHHq", 0x1A2B3C4D, 1, 0, -1))
    raw += block(1, struct.pack("<HHI", 101, 0, 65535))
    for micros, frame in frames:
        raw += block(6, struct.pack("<IIIII", 0, 0, micros, len(frame), len(frame)) + frame)
    return raw


def pair(folder, plan, before, after):
    paths = (folder / "routes.json", folder / "sender.pcap", folder / "receiver.pcapng")
    paths[0].write_text(json.dumps(plan), encoding="utf-8")
    paths[1].write_bytes(pcap(before))
    paths[2].write_bytes(pcapng(after))
    return paths


def loopback(folder, frames=4, universes=1):
    """Wrap actual sent and received payloads in synthetic raw-IP capture headers."""
    outgoing, incoming = [], []
    with (
        closing(socket.socket(socket.AF_INET, socket.SOCK_DGRAM)) as rx,
        closing(socket.socket(socket.AF_INET, socket.SOCK_DGRAM)) as tx,
    ):
        rx.bind((HOST, 0))
        rx.settimeout(2)
        tx.bind((HOST, 0))
        start = time.monotonic_ns()

        def clock():
            return (time.monotonic_ns() - start) // 1000

        class Sink:
            def sendto(self, data, dest):
                if dest not in ((HOST, 6454), (HOST, 5568)):
                    raise AssertionError("Loopback only")
                outgoing.append((clock(), packet(dest[1], data)))
                sent = tx.sendto(data, rx.getsockname())
                raw, peer = rx.recvfrom(2048)
                if peer != tx.getsockname():
                    raise AssertionError("Unexpected sender")
                incoming.append((clock(), packet(dest[1], raw)))
                return sent

        sink = Sink()
        art = bridge.ArtNetBridge(HOST, shared_socket=sink)
        sacn = bridge.SacnBridge()
        sacn.ip, sacn._sock = HOST, sink
        art._sequences[0] = 254
        sacn._sequences[101] = 254
        for i in range(frames):
            for u in range(universes):
                slots = bytes((i + j + u) % 256 for j in range(512))
                art.send_universe(u, slots)
                sacn.send_universe(101 + u, slots)
    plan = dict(version=1, routes=[dict(row, last=universes) for row in PLAN["routes"]])
    return pair(folder, plan, outgoing, incoming)


@unittest.skipUnless(
    shutil.which("node") and (gateway.ROOT / "node_modules/jiti").exists(), "requires npm ci"
)
class GatewayCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.files = loopback(Path(folder.name))
        cls.paired = gateway.decode(*cls.files)

    def test_localhost_two_mirrors_both_sequence_wraps_and_independent_clocks(self):
        data = deepcopy(self.paired)
        for row in data["receiver"]["events"]:
            row[-2] += 3000000
        report = gateway.compare(data)
        self.assertEqual(report["issues"], {})
        self.assertEqual(report["status"], "matched")
        self.assertEqual(report["plannedPorts"], 2)
        self.assertEqual(report["comparedSlots"], 4096)
        self.assertFalse(report["physicalQualification"])
        self.assertNotIn("events", json.dumps(report))

    def test_drop_duplicate_swap_and_changed_level_do_not_cascade(self):
        data = deepcopy(self.paired)
        frames = data["receiver"]["events"]
        frames[0], frames[2] = frames[2], frames[0]
        frames[0][-2], frames[2][-2] = frames[2][-2], frames[0][-2]
        frames[1] = frames[3].copy()
        frames[-1][-1] = frames[-1][-1][:-2] + "ff"
        report = gateway.compare(data)
        self.assertEqual(report["status"], "review")
        self.assertEqual(report["frameTiming"], {})
        self.assertEqual(report["issues"], dict(missing=1, duplicate=1, reordered=1, changedSlots=1))
        self.assertEqual(report["ports"][1]["missingSequences"], [254])
        self.assertEqual(
            report["ports"][1]["differences"], [dict(sequence=1, slot=512, expected=2, observed=255)]
        )

    def test_interleaved_frames_and_span_limit_are_separate_from_per_port_gaps(self):
        data = deepcopy(self.paired)
        for i, event in enumerate(data["sender"]["events"]):
            event[-2] = 25 * (i // 2)
        for i, event in enumerate(data["receiver"]["events"]):
            event[-2] = 9000 + 25 * (i // 2) + (30 if i % 2 else 0)
        data["receiver"]["events"].sort(key=lambda item: item[-2])
        report = gateway.compare(data, gap_limit=26, span_limit=24)
        self.assertEqual(report["issues"], {"receiver.frameSpan": 1, "receiver.frameOverlap": 3})
        self.assertEqual(report["frameTiming"]["receiver"]["maxSpanMs"], 30)
        self.assertEqual(report["frameTiming"]["sender"]["maxSpanMs"], 0)
        self.assertEqual(report["frameTiming"]["receiver"]["p95CompletionIntervalMs"], 25)
        self.assertEqual(gateway.compare(data)["status"], "matched")
        with self.assertRaises(ValueError):
            gateway.compare(data, span_limit=float("nan"))

    def test_changed_source_universe_slot_count_priority_and_gap(self):
        data = deepcopy(self.paired)
        frames = data["receiver"]["events"]
        frames[0][2] = 25
        frames[1][4] = "0" * 32
        frames[3][6] = 30
        frames[4][-1] = "0000"
        frames[-1][-2] += 10000
        issues = gateway.compare(data)["issues"]
        for finding in (
            "unplannedRoute",
            "missing",
            "identityChanged",
            "receiverSlotCount",
            "receiverPriority",
            "controlChanged",
            "receiverGap",
        ):
            self.assertIn(finding, issues)

    def test_wrong_mirror_or_common_trim_at_both_points(self):
        data = deepcopy(self.paired)
        for name in ("sender", "receiver"):
            data[name]["events"][0][-1] = "11" * 512
        self.assertEqual(gateway.compare(data)["issues"], {"mirrorsDisagree": 1})
        self.assertEqual(gateway.compare(self.paired, frame_count=5)["issues"], {"referenceCount": 2})

    def test_damaged_or_ambiguous_reference_cannot_produce_match(self):
        for mode in ("duplicate", "disabled", "missing", "empty", "same", "truncated", "backward"):
            with self.subTest(mode=mode):
                data = deepcopy(self.paired)
                frames = data["sender"]["events"]
                if mode == "duplicate":
                    frames.append(frames[0])
                elif mode == "disabled":
                    frames[0][5] = 0
                elif mode == "missing":
                    del frames[3]
                elif mode == "empty":
                    frames.clear()
                elif mode == "same":
                    data["receiver"] = data["sender"]
                elif mode == "truncated":
                    data["sender"]["invalid"] = 1
                else:
                    data["receiver"]["outOfOrder"] = 1
                self.assertEqual(gateway.compare(data)["status"], "review")

    def test_directed_artsync_expected_even_at_first_frame_boundary(self):
        transport = dict(sourceIp=HOST, artSyncPrefix=24, sacnPriority=100, sacnSync=0)
        plan = dict(version=2, routes=[ART], transport=transport)
        records = []
        for i in range(2):
            payload = b"Art-Net\x00\x00\x50\x00\x0e" + bytes([i + 1, 0, 0, 0, 2, 0]) + bytes(512)
            records.append((25000 * i, packet(6454, payload)))
            sync = b"Art-Net\x00\x00\x52\x00\x0e\x00\x00"
            records.append((25000 * i + 500, packet(6454, sync, "127.0.0.255")))
        with TemporaryDirectory() as folder:

            def compare(receiver):
                return gateway.compare(gateway.decode(*pair(Path(folder), plan, records, receiver)))

            self.assertEqual(compare(records)["status"], "matched")
            issues = compare(records[:1] + records[2:])["issues"]
            self.assertEqual(issues["receiver.artSyncCount"], 1)

    def test_actual_sync_pulse_and_missing_pulse_at_multicast_receiver(self):
        desk = bridge.SacnBridge(priority=130, synchronization=88)
        desk._cid = bytes(range(16))
        records = []
        for i in range(2):
            desk._sequences[101] = i
            levels = desk._build_e131_packet(101, bytes(512))
            sync = desk._extended(1, struct.pack(">BHxx", i, 88))
            records.append((25000 * i, packet(5568, levels, "239.255.0.101")))
            records.append((25000 * i + 500, packet(5568, sync, "239.255.0.88")))
        transport = dict(sourceIp=HOST, artSyncPrefix=0, sacnPriority=130, sacnSync=88)
        plan = dict(version=2, routes=[dict(SACN, ip="multicast")], transport=transport)
        with TemporaryDirectory() as folder:

            def compare(receiver):
                return gateway.compare(gateway.decode(*pair(Path(folder), plan, records, receiver)))

            self.assertEqual(compare(records)["status"], "matched")
            issues = compare(records[:-1])["issues"]
            self.assertEqual(issues["receiver.unresolved"], 1)
            self.assertEqual(issues["sacnSyncCountChanged"], 1)

    def test_cli_rejects_broken_inputs_and_never_overwrites(self):
        plan, before, after = self.files
        with TemporaryDirectory() as folder, redirect_stderr(io.StringIO()), redirect_stdout(io.StringIO()):
            out = Path(folder) / "report.json"
            args = list(map(str, (plan, before, after, "--out", out)))
            self.assertEqual(gateway.main(args), 0)
            saved = out.read_bytes()
            self.assertEqual(gateway.main(args), 2)
            self.assertEqual(out.read_bytes(), saved)
            self.assertEqual(gateway.main([str(plan), str(before), str(before)]), 1)
            bad = Path(folder) / "bad"
            bad.write_bytes(before.read_bytes()[:-9])
            with self.assertRaises(ValueError):
                gateway.decode(plan, bad, after)
            bad.write_text('{"version":1,"version":1,"routes":[]}')
            with self.assertRaises(ValueError):
                gateway.decode(bad, before, after)
            for gap in (float("nan"), 0, float("inf")):
                with self.assertRaises(ValueError):
                    gateway.compare(self.paired, gap)


if __name__ == "__main__":
    unittest.main()
