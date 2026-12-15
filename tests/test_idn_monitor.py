"""No live IDN endpoints. The only peer is an ephemeral loopback responder."""

import contextlib
import io
import json
from pathlib import Path
import socket
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch

from scripts import idn_monitor as idn


HEADER = bytes.fromhex("1107ABCD 2801F100")
DEVICE = bytes.fromhex("0701123456789ABC") + bytes(8)
LABEL = b"Twenty bytes exactly"
FIXTURE = HEADER + DEVICE + LABEL
LOCAL = "127.0.0.1/8"


class IdnTest(unittest.TestCase):
    def test_request(self):
        self.assertEqual(idn.request(0xABCD, 7), bytes.fromhex("1007ABCD"))
        self.assertEqual(idn.request(0), bytes.fromhex("10000000"))
        for seq, group in [(0, 16), (-1, 0), (65536, 1), (True, 0), (1, -1)]:
            with self.assertRaises(ValueError):
                idn.request(seq, group)

    def test_identity_and_flags(self):
        self.assertEqual(
            idn.identity(FIXTURE, 0xABCD, 7),
            dict(
                hostName="Twenty bytes exactly",
                unitId="01-123456789ABC",
                flags=dict(malfunction=True, offline=True, excluded=True, occupied=True, realtime=True),
                version="0.1",
                statusByte=241,
            ),
        )
        for bit, flag in [
            (0, "realtime"),
            (4, "occupied"),
            (5, "excluded"),
            (6, "offline"),
            (7, "malfunction"),
        ]:
            reply = bytearray(FIXTURE)
            reply[6] = 1 << bit
            flags = idn.identity(reply, 0xABCD, 7)["flags"]
            self.assertEqual([name for name, active in flags.items() if active], [flag])

    def test_id_categories_and_padded_unicode(self):
        raw = (
            HEADER + bytes.fromhex("09100A0B0C0102030405") + bytes(6) + "Skåne".encode().ljust(20, b"\0")
        )
        result = idn.identity(raw, 0xABCD, 7)
        self.assertEqual(result["unitId"], "10-0A0B0C0102030405")
        self.assertEqual(result["hostName"], "Skåne")
        self.assertEqual(
            idn.identity(HEADER[:4] + b"\x2c\x02" + raw[6:] + bytes(4), 0xABCD, 7)["version"], "0.2"
        )

    def test_invalid_response(self):
        for raw in [
            FIXTURE[:-1],
            FIXTURE + bytes(4),
            b"",
            HEADER + DEVICE + b"a\0bad".ljust(20, b"\0"),
            HEADER + DEVICE + b"\xff" + bytes(19),
        ]:
            with self.assertRaises(ValueError):
                idn.identity(raw, 0xABCD, 7)
        for i, value in [
            (0, 0x10),
            (1, 6),
            (2, 0),
            (3, 0),
            (4, 39),
            (5, 0x11),
            (7, 1),
            (8, 0),
            (8, 1),
            (8, 16),
            (8, 6),
            (9, 16),
            (23, 1),
        ]:
            raw = bytearray(FIXTURE)
            raw[i] = value
            with self.subTest(offset=i), self.assertRaises(ValueError):
                idn.identity(raw, 0xABCD, 7)

    def test_address_scope(self):
        with patch.object(idn.socket, "socket") as factory:
            for interface, dest in [
                ("127.0.0.1", "127.0.0.1"),
                (LOCAL, "8.8.8.8"),
                (LOCAL, "127.255.255.255"),
                (LOCAL, "127.0.0.0"),
                ("192.168.3.2/24", "192.168.3.255"),
                (LOCAL, "0.0.0.0"),
                ("224.1.2.3/24", "224.1.2.4"),
                ("192.168.4.2/0", "8.8.8.8"),
                (LOCAL, "localhost"),
            ]:
                with self.assertRaises(ValueError):
                    idn.identify(interface, dest)
            for timeout in [0, float("nan"), 6]:
                with self.assertRaises(ValueError):
                    idn.identify(LOCAL, idn.HOST, timeout)
            factory.assert_not_called()
        self.assertEqual(idn.PORT, 7255)

    def test_local_peer(self):
        result = idn.check()
        self.assertTrue(result["simulation"])
        self.assertEqual(result["unitId"], "01-123456789ABC")

    def test_service_map_opt_in(self):
        self.assertNotIn("serviceMap",idn.check())
        table=idn.check(services=True)["serviceMap"]
        self.assertEqual(table["relays"],[{"relay":4,"name":"Remote"}])
        self.assertEqual(table["services"][1],dict(id=9,type=1,default=False,relay=4,name="Side"))
        self.assertTrue(table["services"][0]["default"])

    def test_service_map_rejects_broken_references_and_short_tables(self):
        head=bytes.fromhex("1307abcd 04180002")
        item=bytes([7,1,1,0])+bytes(20)
        valid=head+item+bytes([8,1,0,0])+bytes(20)
        self.assertEqual(len(idn.service_map(valid,0xabcd,7)["services"]),2)
        for raw in [valid[:-1],valid+b"x",head+item*2,head+item+bytes([8,1,0,3])+bytes(20),
                    head+item+bytes([8,1,1,0])+bytes(20),head+item+bytes([8,1,0,0])+b"a\0b"+bytes(17)]:
            with self.assertRaises(ValueError):
                idn.service_map(raw,0xabcd,7)

    def test_only_one_request_and_ignores_mismatches(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as desk:
            desk.bind((idn.HOST, 0))
            desk.settimeout(1)
            requests = []

            def respond():
                msg, peer = desk.recvfrom(128)
                requests.append(msg)
                desk.sendto(msg, peer)
                desk.sendto(b"\x11\x04" + msg[2:] + FIXTURE[4:], peer)
                desk.sendto(b"\x11" + msg[1:] + FIXTURE[4:], peer)

            worker = threading.Thread(target=respond, daemon=True)
            worker.start()
            result = idn.identify(LOCAL, idn.HOST, group=12, _test_port=desk.getsockname()[1])
            worker.join(timeout=1)
            self.assertEqual(result["rejected"], 2)
            self.assertEqual(requests[0][:2], bytes([0x10, 12]))
            self.assertEqual(len(requests[0]), 4)
            desk.settimeout(0.05)
            with self.assertRaises(socket.timeout):
                desk.recvfrom(128)

    def test_timeout(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as peer:
            peer.bind((idn.HOST, 0))
            with self.assertRaisesRegex(TimeoutError, "No matching identification reply"):
                idn.identify(LOCAL, idn.HOST, timeout=0.05, _test_port=peer.getsockname()[1])

    def test_export_does_not_overwrite(self):
        with TemporaryDirectory() as temp:
            path = Path(temp, "response.json")
            with patch("sys.argv", ["idn_monitor.py", "--check", "--output", str(path)]):
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(idn.main(), 0)
                first = path.read_bytes()
                self.assertEqual(json.loads(first)["schema"], idn.SCHEMA)
                with contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(idn.main(), 1)
                self.assertEqual(path.read_bytes(), first)


if __name__ == "__main__":
    unittest.main()
