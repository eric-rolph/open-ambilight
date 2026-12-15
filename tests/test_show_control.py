"""Wire fixtures and opt-in control tests. UDP and HTTP traffic stays on loopback."""

from contextlib import closing
import http.client
import json
import math
import socket
import struct
import threading
import time
import unittest
from unittest.mock import patch

from scripts import show_control as ctrl
from scripts import show_protocols as wire

HOST = ctrl.HOST
LEVEL = "/open-ambilight/preview/level"
PING = b"/eos/ping\0\0\0,s\0\0test\0\0\0\0"
FADER = b"/Page1/Fader201\0,i\0\0\0\0\0\x32"
BUNDLE = b"#bundle\0" + struct.pack(">Q", 1)
# One v2.0 source named 'Desk' and tracker 7 'Lead'.
INFO = bytes.fromhex(
    "5667 2880 0000 0c00 6400000000000000 0200ff01 01000400 4465736b "
    "0200 0c80 0700 0880 0000 0400 4c656164"
)
DATA = bytes.fromhex(
    "5567 2880 0000 0c00 6400000000000000 0200ff01 "
    "0100 1480 0700 1080 0000 0c00 0000a03f 00000040 000040c0"
)


def packet(raw, timestamp=100, sequence=255, count=1, tracker=7):
    data = bytearray(raw)
    struct.pack_into("<Q", data, 8, timestamp)
    struct.pack_into("<BB", data, 18, sequence, count)
    struct.pack_into("<H", data, 24 if raw == DATA else 32, tracker)
    return bytes(data)


def wait(test):
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        if test():
            return
        time.sleep(0.01)
    raise AssertionError("No loopback response")


class OscTests(unittest.TestCase):
    def test_addresses_and_exact_bytes(self):
        self.assertEqual(wire.encode_osc("/eos/ping", "s", ["test"]), PING)
        self.assertEqual(wire.encode_osc("/Page1/Fader201", "i", [50]), FADER)
        self.assertEqual(wire.encode_osc("/a", "", []), b"/a\0\0,\0\0\0")
        self.assertEqual(wire.decode_osc(FADER)[0]["args"], [50])

    def test_typed_args(self):
        tags = "ifsbdhtrmcSTFNI"
        args = [
            -2147483648,
            0.125,
            "é",
            "AAE=",
            -0.25,
            "-9223372036854775808",
            "18446744073709551615",
            "828100ff",
            "0190447f",
            "k",
            "Alt",
            True,
            False,
            None,
            None,
        ]
        message = wire.decode_osc(wire.encode_osc("/preview", tags, args))
        self.assertEqual(message, [dict(path="/preview", tags=tags, args=args, timeTag=None)])

    def test_bundles_and_atomic_rejection(self):
        bundle = BUNDLE + struct.pack(">I", len(PING)) + PING
        raw = BUNDLE + struct.pack(">I", len(bundle)) + bundle + struct.pack(">I", len(FADER)) + FADER
        self.assertEqual([e["args"] for e in wire.decode_osc(raw)], [["test"], [50]])
        monitor = wire.OscMonitor()
        with self.assertRaises(ValueError):
            monitor.accept(raw + b"\0" * 4, 0)
        self.assertEqual(monitor.messages, 0)
        monitor.accept(raw, 10)
        self.assertEqual(monitor.status(11)["events"][0]["timeTag"], "1")
        self.assertEqual(monitor.status(11)["events"][1]["ageMs"], 1000)
        for _ in range(9):
            raw = BUNDLE + struct.pack(">I", len(raw)) + raw
        with self.assertRaises(ValueError):
            wire.decode_osc(raw)

    def test_monitor_is_bounded(self):
        monitor = wire.OscMonitor()
        for i in range(64):
            monitor.accept(wire.encode_osc("/cmd", "i", [i]), 1)
        self.assertEqual(monitor.status(2)["events"][0]["args"], [63])
        self.assertEqual(len(monitor.events), 24)

    def test_invalid_osc(self):
        for args in (
            ("bad", "", []),
            ("/any/*", "", []),
            ("/", "s", ["a"]),
            ("/a", "i", [True]),
            ("/a", "f", [math.inf]),
            ("/a", "d", [math.nan]),
            ("/a", "b", ["*"]),
            ("/a", "s", ["a\0b"]),
            ("/a", "f", []),
            ("/a", "r", ["ffffffff00"]),
            ("/a", "T", [1]),
            ("/a", "g", [1]),
            ("/a", "i", [2**31]),
            ("/a", "h", ["9223372036854775808"]),
            ("/a", "s" * 9, ["x" * 2048] * 9),
        ):
            with self.subTest(args=args[1]), self.assertRaises(ValueError):
                wire.encode_osc(*args)
        for data in (
            b"",
            PING[:-1],
            b"/x\0a,\0\0\0",
            PING + b"\0" * 4,
            b"/a\0\0,b\0\0\xff\xff\xff\xff",
            b"/a\0\0,f\0\0" + struct.pack(">f", math.nan),
            b"/a\0\0,!\0\0",
            b"abcd",
            BUNDLE[:8],
        ):
            with self.subTest(data=data), self.assertRaises(ValueError):
                wire.decode_osc(data)

    def test_oscquery_values_are_preview_only(self):
        with closing(ctrl.Control()) as control:
            self.assertEqual(control.query("/", "HOST_INFO")[0], 503)
            control.osc.start(0)
            port = control.osc.port
            self.assertEqual(control.query("/", "HOST_INFO")[1]["OSC_PORT"], port)
            self.assertEqual(control.query(LEVEL, "TYPE"), (200, {"TYPE": "f"}))
            self.assertEqual(control.query(LEVEL, "VALUE"), (204, None))
            self.assertEqual(control.query("/cmd", "")[0], 404)
            control.osc.monitor.accept(wire.encode_osc(LEVEL, "s", ["5"]), 100)
            self.assertEqual(control.query(LEVEL, "VALUE"), (204, None))
            control.osc.monitor.accept(wire.encode_osc(LEVEL, "f", [0.25]), 101)
            self.assertEqual(control.query(LEVEL, "VALUE"), (200, {"VALUE": [0.25]}))
            control.osc.stop()
            self.assertEqual(control.query(LEVEL, "VALUE")[0], 503)


class TrackerTests(unittest.TestCase):
    def setUp(self):
        self.monitor = wire.PsnMonitor()

    def test_known_frame(self):
        self.monitor.accept(INFO, 1)
        self.assertEqual(self.monitor.status(1)["system"], "Desk")
        self.assertTrue(self.monitor.status(1)["trackers"][0]["stale"])
        self.monitor.accept(DATA, 1.1)
        point = self.monitor.status(1.2)["trackers"][0]
        self.assertEqual(point, dict(id=7, name="Lead", position=[1.25, 2, -3], ageMs=100, stale=False))
        self.assertTrue(self.monitor.status(2.2)["trackers"][0]["stale"])
        self.assertEqual(wire.tracker_pair(7, "Lead", [1.25, 2, -3], 100, 255)[1], DATA)

    def test_additional_fields(self):
        extra = b"".join(struct.pack("<HHfff", key, 12, key, key, key) for key in [1, 2, 4, 5])
        extra += struct.pack("<HHfHHQ", 3, 4, 0.75, 6, 8, 9007199254740994)
        raw = bytearray(DATA + extra)
        for offset in [2, 22, 26]:
            raw[offset] += len(extra)
        self.monitor.accept(bytes(raw), 1)
        row = self.monitor.status(1)["trackers"][0]
        for index, name in wire.VECTOR.items():
            if index:
                self.assertEqual(row[name], [index] * 3)
        self.assertEqual(row["status"], 0.75)
        self.assertEqual(row["timestampUs"], "9007199254740994")

    def test_assembler_and_rollover(self):
        for raw in [INFO, DATA]:
            self.monitor.accept(packet(raw, count=2, tracker=7), 0)
            self.assertEqual(self.monitor.status(0.01)["pending"], 1)
            with self.assertRaises(ValueError):
                self.monitor.accept(packet(raw, count=2, tracker=7), 0.02)
            self.monitor.accept(packet(raw, count=2, tracker=8), 0.03)
        self.assertEqual(len(self.monitor.status(0.03)["trackers"]), 2)
        self.monitor.accept(packet(DATA, 101, 0, 2), 0.04)
        self.monitor.accept(packet(DATA, 102, 1), 0.05)
        with self.assertRaises(ValueError):
            self.monitor.accept(DATA, 0.06)
        self.assertEqual(self.monitor.incomplete, 1)
        self.monitor.accept(packet(DATA, 103, 2, 2), 0.07)
        self.assertEqual(self.monitor.status(0.6)["incomplete"], 2)
        self.monitor.accept(DATA, 3)
        self.assertEqual(self.monitor.frames, 3)

    def test_invalid_field_shapes_do_not_refresh_tracker(self):
        self.monitor.accept(DATA, 0)
        for raw in [
            DATA[:-1],
            DATA + DATA,
            b"",
            DATA[:16] + b"\1" + DATA[17:],
            DATA[:19] + b"\0" + DATA[20:],
            DATA[:3] + b"\0" + DATA[4:],
            DATA[:-4] + struct.pack("<f", math.inf),
            DATA[:-4] + struct.pack("<f", math.nan),
        ]:
            with self.assertRaises(ValueError):
                wire.decode_psn(raw)
        self.assertTrue(self.monitor.status(2)["trackers"][0]["stale"])
        for arguments in ((-1, "test", [1, 2, 3]), (65536, "t", [1, 2, 3]), (5, "x", [0, math.nan, 1])):
            with self.assertRaises(ValueError):
                wire.tracker_pair(*arguments, timestamp=1, frame=1)

    def test_multicast_requires_opt_in(self):
        with patch("scripts.show_control.socket.socket") as create:
            with closing(ctrl.Control(multicast=True)) as control:
                create.assert_not_called()
                sock = create.return_value
                sock.getsockname.return_value = ("", 56565)
                with patch("scripts.show_control.threading.Thread"):
                    control.psn.start(56565)
                sock.setsockopt.assert_called_with(
                    socket.IPPROTO_IP,
                    socket.IP_ADD_MEMBERSHIP,
                    socket.inet_aton("236.10.10.10") + socket.inet_aton("127.0.0.1"),
                )


class LoopbackTests(unittest.TestCase):
    def test_console_feedback_over_udp_is_read_only_and_list_scoped(self):
        with closing(ctrl.Control()) as control, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as desk:
            desk.bind((HOST, 0))
            desk.settimeout(0.08)
            control.osc.start(0)
            messages = [("/eos/out/event/cue/2/4.5/fire", "s", ["Drop"]),
                        ("/eos/out/active/cue/2/4.5", "f", [0.25]),
                        ("/eos/out/pending/cue/2/5/2", "", []),
                        ("/eos/out/active/cue/1/2", "f", [0.55]),
                        ("/gma3/Page1/Fader201", "i", [254]),
                        ("/Page1/Fader201", "i", [50]),
                        ("/eos/out/active/cue/1/2", "f", [4.0]),
                        ("/eos/out/active/cue/2/7", "f", [1.0])]
            for msg in messages:
                desk.sendto(wire.encode_osc(*msg), (HOST, control.osc.port))
            wait(lambda: control.osc.received == len(messages))
            rows = control.status()["osc"]["desks"]
            self.assertEqual(len(rows), 6)
            self.assertEqual([r["address"] for r in rows], [
                "2/7", "/Page1/Fader201", "/gma3/Page1/Fader201", "1/2", "2/5", "2/4.5"])
            self.assertEqual([r["value"] for r in rows], [
                "100.0%", "50 raw", "254 raw", "55.0%", "Part 2", "fire · Drop"])
            with self.assertRaises(socket.timeout):
                desk.recvfrom(512)
            control.osc.stop()
            self.assertEqual(control.status()["osc"]["desks"], [])

    def test_bounded_feedback_no_future_bundles(self):
        listener = wire.OscMonitor()
        for i in range(80):
            listener.accept(wire.encode_osc("/Page2/Fader" + str(i+1), "i", [80]), 1)
        listener.accept(b"#bundle\0" + struct.pack(">QI", 2, len(FADER)) + FADER, 1)
        rows = listener.status(4)["desks"]
        self.assertEqual(len(rows), 64)
        self.assertEqual(rows[0]["address"], "/Page2/Fader80")
        self.assertEqual(rows[-1]["ageMs"], 3000)

    def test_self_check(self):
        self.assertTrue(ctrl.verify()["verified"])

    def test_guard(self):
        for value in ("0.0.0.0", "224.2.2.2", "255.255.255.255", "localhost", "::1"):
            with self.assertRaises(ValueError):
                ctrl.Control(allow_osc=(value, 9000))
        with closing(ctrl.Control()) as control:
            cmd = dict(
                protocol="osc",
                action="send",
                path="/eos/ping",
                tags="",
                args=[],
                destination=[HOST, 9000],
            )
            with self.assertRaises(ValueError):
                control.run(cmd)
            with self.assertRaises(ValueError):
                control.run(dict(protocol="osc", action="listen", port=0))
            with self.assertRaises(ValueError):
                control.run(dict(protocol="other", action="listen", port=8000))

    def test_two_way_and_no_forwarding(self):
        with (
            closing(ctrl.Control()) as control,
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as desk,
        ):
            desk.bind((HOST, 0))
            desk.settimeout(1)
            control.osc.start(0)
            control.targets["osc"] = desk.getsockname()
            cmd = dict(protocol="osc", action="send", path="/eos/ping", tags="s", args=["test"])
            with self.assertRaises(ValueError):
                control.run({**cmd, "destination": [HOST, 1]})
            control.run({**cmd, "destination": list(desk.getsockname())})
            msg, address = desk.recvfrom(1024)
            self.assertEqual(msg, PING)
            self.assertEqual(address, (HOST, control.osc.port))
            desk.sendto(b"malformed", address)
            desk.sendto(b"/eos/out/ping\0\0\0,s\0\0test\0\0\0\0", address)
            wait(lambda: control.osc.received == 1)
            self.assertEqual(control.status()["osc"]["events"][0]["path"], "/eos/out/ping")
            self.assertEqual(control.osc.rejected, 1)
            desk.settimeout(0.05)
            with self.assertRaises(socket.timeout):
                desk.recvfrom(1024)
            with self.assertRaises(ValueError):
                control.osc.start(0)

    def test_filter(self):
        with (
            closing(ctrl.Control(source="127.0.0.2")) as control,
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as desk,
        ):
            desk.bind((HOST, 0))
            control.osc.start(0)
            desk.sendto(PING, (HOST, control.osc.port))
            wait(lambda: control.osc.filtered == 1)
            self.assertEqual(control.status()["osc"]["events"], [])


class HttpTests(unittest.TestCase):
    def setUp(self):
        server = ctrl.ShowControlServer(port=0)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        self.server = server
        self.headers = {
            "Content-Type": "application/json",
            "Origin": f"http://{HOST}:{server.server_port}",
            "X-Ambilight": "operator",
        }

    def call(self, path, body=None, headers=None):
        with closing(http.client.HTTPConnection(HOST, self.server.server_port, timeout=2)) as conn:
            conn.request("GET" if body is None else "POST", path, body, headers or {})
            r = conn.getresponse()
            return r.status, r.read(), r.getheader("Access-Control-Allow-Origin")

    def test_status_and_http_boundary(self):
        self.assertEqual(self.call("/api/status", headers={"Origin": ctrl.STUDIO})[2], ctrl.STUDIO)
        self.assertEqual(self.call("/api/status", headers={"Host": "example.com"})[0], 403)
        self.assertEqual(self.call("/api/status", headers={"Origin": "null"})[0], 403)
        self.assertEqual(
            self.call("/api/control", "{}", {**self.headers, "Origin": ctrl.STUDIO})[0], 403
        )
        self.assertEqual(self.call("/api/control", '{"action":"check"}')[0], 403)
        self.assertEqual(self.call("/api/control", '{"action":"check"}', self.headers)[0], 200)
        self.assertEqual(
            self.call("/api/control", '{"action":"check","action":"check"}', self.headers)[0], 400
        )
        self.assertEqual(self.call("/api/control", "[]", self.headers)[0], 400)
        self.assertEqual(self.call("/api/control", '{"action":"check","foo":0}', self.headers)[0], 400)
        self.assertFalse(self.server.control.osc.status()["listening"])

    def test_preview_and_query(self):
        self.assertIn(b"Show monitor", self.call("/", headers={"Accept": "text/html"})[1])
        self.assertEqual(self.call("/?HOST_INFO")[0], 503)
        self.server.control.osc.start(0)
        self.assertIn(b"FULL_PATH", self.call("/")[1])
        for path in ("/?HOST_INFO", "/open-ambilight/preview", "/control.js", "/control.css"):
            self.assertEqual(self.call(path)[0], 200)
        raw = json.dumps(
            dict(protocol="osc", action="preview", path="/Page1/Fader201", tags="i", args=[50])
        )
        status, blob, _ = self.call("/api/control", raw, self.headers)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(blob)["hex"][0], FADER.hex(" "))
        self.assertFalse(self.server.control.osc.received)


if __name__ == "__main__":
    unittest.main()
