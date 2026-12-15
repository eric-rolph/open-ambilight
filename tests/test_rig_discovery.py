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
                for pid, data in ((96, INFO), (128, b"Profile"), (129, b"Vendor"), (130, b"Stage right")):
                    request, client = gateway.recvfrom(1024)
                    self.assertEqual(request[8:10], b"\0\x83")
                    self.assertEqual(request[43:47], bytes([32, 0, pid, 0]))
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
                    r.main(["rdm", *base, "--controller-uid", r.uid_text(UID)])
                remote.result()
                inv = json.loads(out.getvalue())
                self.assertFalse(inv["warnings"])
                self.assertFalse(inv["simulated"])
                f = inv["fixtures"][0]
                self.assertEqual(
                    (f["model"], f["manufacturer"], f["label"], f["startAddress"]),
                    ("Profile", "Vendor", "Stage right", 1),
                )

    def test_fragmented_tcp_rdmnet(self):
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
                entry = b"\xf0\0\x2e\0\0\0\x05" + bytes.fromhex("3210" * 8) + FIX + b"\0" + bytes(16)
                sock.sendall(packet(15, b"") + packet(7, request[-46:] + entry))
                self.assertEqual(r.exact(sock, 46, end)[-7:], b"\xf0\0\x07\0\x0e\0\0")

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server, ThreadPoolExecutor(1) as pool:
            server.bind((IP, 0))
            server.settimeout(3)
            server.listen(1)
            remote = pool.submit(broker)
            with redirect_stdout(io.StringIO()) as out:
                r.main(
                    [
                        "clients",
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
            remote.result()
            inv = json.loads(out.getvalue())["brokers"][0]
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
