"""OSC compatibility and isolated transport exercises. No external network or equipment."""

from contextlib import redirect_stderr
from http.client import HTTPConnection
from io import StringIO
import json
import socket
import threading
import time
import unittest

from scripts.console_session import Desk, ORIGIN, FOCUS, monitor, monitor_tcp, parse_args, server
from scripts.console_stream import OscStream, framed
from scripts.show_protocols import decode_osc, encode_osc, OSC_LIMIT, OscMonitor


HOST = "127.0.0.1"
UID = "00000000-0000-0000-0000-000000000017"
PATCH = "/eos/out/get/patch/17/1/"
TYPES = "issssiii" + "s" * 11 + "ii"
VALUES = [-1, UID, "House", "Maker", "Wash", 513, 514, 97, "Gel"] + ["Private"] * 10 + [2, 537]


class Feedback(unittest.TestCase):
    def test_patch_joins_only_current_channel_part_and_matching_uid_and_index(self):
        desk = Desk("eos", HOST, eos_query=3032, framing="length", patch=(17, 1))
        desk.connection = 1
        desk.reset_link("connected")
        packet = encode_osc(PATCH + "list/0/21", TYPES, VALUES)
        desk.receive(packet, HOST, 0)
        self.assertNotIn("patch", desk.snapshot(0))

        def confirm(t):
            ping = decode_osc(desk.queries(t)[0])[0]
            replies = desk.receive(encode_osc("/eos/out/ping", "s", ping["args"]), HOST, t + 0.1)
            return [decode_osc(r)[0]["path"] for r in replies]

        self.assertEqual(confirm(0), ["/eos/get/session", "/eos/get/version", "/eos/get/patch/17/1"])
        for path, tags, args in [
            (PATCH.replace("/17/", "/18/") + "list/0/21", TYPES, VALUES),
            (PATCH.replace("/17/1/", "/17/0/") + "list/0/21", TYPES, VALUES),
            (PATCH + "list/0/20", TYPES, VALUES),
            (PATCH + "list/0/21", TYPES, VALUES[:-1] + [512]),
            (PATCH + "list/0/21", TYPES, [-1, "invalid", *VALUES[2:]]),
            (PATCH + "list/0/21", "f" + TYPES[1:], VALUES),
            (PATCH + "list/8/13", TYPES[8:], VALUES[8:]),
            (PATCH + "augment3d/beam", "isfsissfF", [-1, UID, 8, "", 4, "", "", 0, False]),
        ]:
            desk.receive(encode_osc(path, tags, args), HOST, 0.2)
        self.assertEqual(desk.rejected, 9)
        desk.receive(packet, "127.0.0.2", 0.3)
        desk.receive(encode_osc(PATCH + "list/0/8", TYPES[:8], VALUES[:8]), HOST, 0.35)
        self.assertNotIn("patch", desk.snapshot(0.35))
        desk.receive(
            encode_osc(PATCH + "augmented3d/position", "isffffffi", [-1, UID, 1, 2, 3, 4, 5, 6, 7]),
            HOST,
            0.36,
        )
        desk.receive(encode_osc(PATCH + "list/8/13", TYPES[8:], VALUES[8:]), HOST, 0.4)
        desk.receive(
            encode_osc(
                PATCH + "augment3d/beam",
                "isfsiffssfF",
                [-1, UID, 8, "Amber", 1, 0.25, 12, "1", "Moon", 7, False],
            ),
            HOST,
            0.5,
        )
        result = desk.snapshot(0.6)
        self.assertNotIn("Private", json.dumps(result))
        record = result["patch"]
        self.assertEqual(record["position"]["orientation"], [4, 5, 6])
        self.assertEqual(record["beam"]["shutters"], [0.25, 12])
        self.assertEqual(record["beam"]["name"], "Moon")
        self.assertEqual(record["partCount"], 2)
        self.assertEqual([record[k] for k in ("start", "intensity", "end")], [513, 514, 537])
        self.assertEqual(confirm(1), [])
        self.assertNotIn("patch", desk.snapshot(12))
        confirm(13)
        self.assertNotIn("patch", desk.snapshot(13.2))
        desk.receive(encode_osc(PATCH + "list/0/20", TYPES[:20], VALUES[:20]), HOST, 13.3)
        desk.receive(
            encode_osc(PATCH + "augment3d/position", "isffffffi", [-1, UID[:-1] + "9", 1, 2, 3, 4, 5, 6, 7]),
            HOST,
            13.4,
        )
        desk.receive(encode_osc(PATCH + "list/20/1", "i", [537]), HOST, 15.2)
        record = desk.snapshot(15.2)["patch"]
        self.assertNotIn("position", record)
        self.assertNotIn("beam", record)
        self.assertIsNone(record["end"])
        desk.reset_link("retrying")
        self.assertNotIn("patch", desk.snapshot(16))

    def test_eos_receipt_liveness_and_recovery(self):
        desk = Desk("eos", HOST, eos_query=5000)
        ping = desk.queries(0)[0]
        args = decode_osc(ping)[0]["args"]
        reply = encode_osc("/eos/out/ping/", "s", args)
        self.assertEqual(desk.snapshot(0)["status"], "waiting")
        self.assertEqual(desk.receive(reply, "127.0.0.2", 0.1), [])
        self.assertEqual(desk.receive(ping, HOST, 0.1), [])
        self.assertEqual(desk.receive(encode_osc("/eos/out/ping", "s", ["wrong"]), HOST, 0.1), [])
        self.assertEqual(len(desk.receive(reply, HOST, 0.2)), 2)
        self.assertEqual(desk.receive(reply, HOST, 0.3), [])
        version = encode_osc("/eos/out/get/version", "s", ["test"])
        desk.receive(version, HOST, 0.4)
        desk.receive(version, HOST, 0.5)
        current = desk.snapshot(0.5)
        self.assertEqual(current["ignored"], 5)
        self.assertEqual(current["rows"][0]["value"], "test")
        self.assertEqual(current["rttMs"], 200)
        self.assertEqual(current["status"], "responding")
        abandoned = decode_osc(desk.queries(1)[0])[0]["args"]
        desk.queries(2)
        self.assertEqual(desk.receive(encode_osc("/eos/out/ping", "s", abandoned), HOST, 2.1), [])
        desk.receive(encode_osc("/eos/out/event/cue/1/2/fire", "s", ["End"]), HOST, 3.4)
        self.assertEqual(desk.snapshot(3.4)["status"], "stale")
        self.assertEqual(desk.snapshot(3.4)["missed"], 1)
        self.assertIsNone(desk.snapshot(3.4)["rttMs"])
        self.assertEqual(desk.snapshot(11)["status"], "silent")
        self.assertEqual(desk.snapshot(11)["rows"], [])
        token = decode_osc(desk.queries(11)[0])[0]["args"]
        desk.receive(encode_osc("/eos/out/ping", "s", token), HOST, 11.1)
        self.assertEqual(desk.snapshot(11.1)["rows"], [])

    def test_passive_eos(self):
        desk = Desk("eos", HOST)
        self.assertEqual(desk.queries(0), [])
        for i in [1, 2]:
            desk.receive(encode_osc(f"/eos/out/active/cue/1/{i}", "f", [0.5]), HOST, i)
        self.assertEqual(
            desk.snapshot(2)["rows"], [dict(kind="Eos active", address="1/2", value="50.0%", ageMs=0)]
        )
        desk.receive(encode_osc("/eos/out/pending/cue/text", "s", ["Coda"]), HOST, 3)
        self.assertEqual(desk.snapshot(3)["rows"][0]["value"], "Coda")
        desk.receive(encode_osc("/Page1/Fader201", "i", [5]), HOST, 12)
        self.assertEqual(desk.snapshot(13)["status"], "silent")
        desk.receive(encode_osc("/eos/out/pending/cue/1/3.1/4", "", []), HOST, 14)
        self.assertEqual(len(desk.snapshot(14)["rows"]), 1)

    def test_ma_prefix_range_and_object_messages(self):
        desk = Desk("ma3", HOST, prefix="Pit", fader_range=255)
        self.assertEqual(desk.queries(5), [])
        for msg in [
            b"bad",
            encode_osc("/cmd", "s", ["ignored"]),
            encode_osc("/Pit/Page1/Fader201", "i", [256]),
            encode_osc("/pit/Page1/Fader201", "i", [127]),
            encode_osc("/Pit/13.13.1.6.1", "sif", ["Master", 3, -1]),
        ]:
            self.assertEqual(desk.receive(msg, HOST, 4), [])
        self.assertEqual(desk.snapshot(4)["status"], "waiting")
        desk.receive(encode_osc("/Pit/Page1/Fader201", "i", [128]), HOST, 5)
        self.assertEqual(desk.snapshot(5)["rows"][0]["value"], "128/255 · 50.2%")
        for tags, values, result in [
            ("si", ["Flash", 1], "Pressed"),
            ("si", ["Flash", 0], "Released"),
            ("sif", ["Master", 3, 33], "33.0%"),
            ("sii", ["Master", 2, -5], "-5% · mode 2"),
        ]:
            self.assertEqual(desk.receive(encode_osc("/Pit/13.13.1.6.1", tags, values), HOST, 5), [])
            self.assertEqual(desk.snapshot(5)["rows"][0]["value"], result)
        self.assertEqual(len(desk.snapshot(5)["rows"]), 4)
        for i in range(70):
            desk.receive(encode_osc(f"/Pit/Fader{201 + i}", "i", [i]), HOST, 6)
        self.assertEqual(len(desk.snapshot(6)["rows"]), 64)
        self.assertEqual(desk.snapshot(6)["status"], "receiving")
        self.assertEqual(desk.snapshot(9)["status"], "stale")
        self.assertEqual(desk.snapshot(16)["rows"], [])
        with self.assertRaises(ValueError):
            Desk("ma3", HOST, eos_query=5000)

    def test_udp_http_end_to_end(self):
        with (
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as eos,
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp,
        ):
            for sock in (eos, udp):
                sock.bind((HOST, 0))
                sock.settimeout(2)
            desk = Desk("eos", HOST, eos_query=eos.getsockname()[1])
            with server(desk, 0) as http:
                stop = threading.Event()
                workers = [
                    threading.Thread(target=http.serve_forever),
                    threading.Thread(target=monitor, args=(desk, udp, stop)),
                ]
                for worker in workers:
                    worker.start()
                client = HTTPConnection(HOST, http.server_port, timeout=2)
                try:
                    ping = decode_osc(eos.recv(1024))[0]
                    self.assertEqual(ping["path"], "/eos/ping")
                    eos.sendto(encode_osc("/eos/out/ping", "s", ping["args"]), udp.getsockname())
                    for path in ("/eos/get/session", "/eos/get/version"):
                        request = decode_osc(eos.recv(1024))[0]
                        self.assertEqual((request["path"], request["tags"]), (path, ""))
                        eos.sendto(
                            encode_osc(path.replace("/get/", "/out/get/"), "si", ["lab", 1]),
                            udp.getsockname(),
                        )
                    for forbidden in ({"Origin": "https://example.org"}, {"Host": "example.org"}):
                        client.request("GET", "/api/console-session", headers=forbidden)
                        denied = client.getresponse()
                        self.assertEqual(denied.status, 403)
                        denied.read()
                    for _ in range(30):
                        client.request("GET", "/api/console-session", headers={"Origin": ORIGIN})
                        result = client.getresponse()
                        self.assertEqual(result.getheader("Access-Control-Allow-Origin"), ORIGIN)
                        snapshot = json.loads(result.read())
                        if len(snapshot["rows"]) == 2:
                            break
                        time.sleep(0.01)
                    self.assertEqual(snapshot["status"], "responding")
                    self.assertEqual({r["kind"] for r in snapshot["rows"]}, {"Session", "Version"})
                finally:
                    client.close()
                    stop.set()
                    http.shutdown()
                    for worker in workers:
                        worker.join(2)
                        self.assertFalse(worker.is_alive())


class ConsoleInputs(unittest.TestCase):
    def test_snapshot_and_desk_agree_on_feedback_and_inputs(self):
        eos = [
            ("/eos/out/active/cue/", "f", [0.5], "Cue progress"),
            ("/eos/out/active/cue", "f", [1.0], "Cue progress"),
            ("/eos/out/active/cue/text", "s", ["2/1 Dawn 5.0"], "Cue text"),
            ("/eos/out/pending/cue/text", "s", ["2/2 Day 5.0"], "Cue text"),
            ("/eos/out/active/chan", "is", [17, "Wash"], "Channel"),
            ("/eos/out/active/wheel/2", "sif", ["Tilt [12]", 2, 12], "Wheel"),
            ("/eos/out/param/tilt", "fff", [12, -180, 180], "Parameter"),
            ("/eos/out/param/pan", "fff", [-45, -270, 270], "Parameter"),
        ]
        ma = [
            ("/13.13.1.6.42", "sis", ["Flash", 1, "Dawn 5 River 17"], "Button"),
            ("/13.13.1.6.42", "sif", ["Master", 1, 62.5], "Object fader"),
            ("/13.13.1.6.42", "sii", ["Master", 0, -5], "Fader delta"),
            ("/DataPool4/Page3/Fader212", "f", [62.5], "Executor"),
            ("/DataPool4/Fader212", "T", [True], "Executor"),
            ("/Encoder212", "f", [-12.5], "Encoder input"),
            ("/Page3/Key212", "F", [False], "Key input"),
        ]
        for name, messages, prefix in [("eos", eos, ""), ("ma3", ma, ""), ("ma3", ma, "Pit")]:
            desk = Desk(name, HOST, prefix=prefix)
            monitor = OscMonitor()
            for index, (path, tags, args, kind) in enumerate(messages):
                packet = encode_osc(("/" + prefix if prefix else "") + path, tags, args)
                monitor.accept(packet, index)
                self.assertEqual(desk.receive(packet, HOST, index), [])
                rows = desk.snapshot(index)["rows"]
                self.assertEqual(rows[0]["kind"], kind)
                self.assertEqual(rows, monitor.status(index)["desks"])
                if tags == "sis":
                    self.assertIn(args[2], rows[0]["value"])
            if name == "eos":
                channel = encode_osc("/eos/out/active/chan", "is", [19, "Profile"])
                desk.receive(channel, HOST, 9)
                monitor.accept(channel, 9)
                rows = desk.snapshot(9)["rows"]
                self.assertEqual(rows, monitor.status(9)["desks"])
                self.assertFalse({"Parameter", "Wheel"}.intersection(r["kind"] for r in rows))

    def test_bad_shapes_and_ranges_do_not_become_feedback(self):
        cases = [
            ("/eos/out/active/cue", "i", [1]),
            ("/eos/out/active/cue", "f", [1.1]),
            ("/eos/out/active/wheel/0", "sif", ["pan", 2, 3]),
            ("/eos/out/active/wheel/1", "sif", ["pan", 7, 3]),
            ("/eos/out/param/pan", "fff", [500, 0, 300]),
            ("/eos/out/param/pan", "f", [30]),
            ("/eos/out/active/chan", "is", [-1, "Bad"]),
            ("/DataPool1/Encoder1", "i", [-101]),
            ("/DataPool1/Page1/Key1", "i", [2]),
            ("/Page1/Fader1", "f", [-1]),
            ("/13.13.1.6.42", "sis", ["Flash", 2, "Dawn"]),
            ("/13.13.1.6.42", "sif", ["Master", 8, 50]),
            ("/cmd", "s", ["test"]),
        ]
        listener = OscMonitor()
        for path, tags, args in cases:
            packet = encode_osc(path, tags, args)
            desk = Desk("eos" if path.startswith("/eos/") else "ma3", HOST)
            desk.receive(packet, HOST, 0)
            listener.accept(packet, 0)
            self.assertEqual(desk.snapshot(0)["ignored"], 1)
            self.assertEqual(listener.status(0)["desks"], [], path)
        packet = encode_osc("/eos/out/event/cue/1/5/fire", "s", ["A" * 129])
        listener.accept(packet, 0)
        self.assertTrue(listener.status(0)["desks"][0]["value"].startswith("Long label"))


class StreamTests(unittest.TestCase):
    def test_exact_wire_and_partial_frames(self):
        data = b"\x00\x01\xc0\xdbABCD"
        for form, expected in [
            ("length", b"\x00\x00\x00\x08" + data),
            ("slip", b"\xc0\x00\x01\xdb\xdc\xdb\xddABCD\xc0"),
        ]:
            self.assertEqual(framed(data, form), expected)
            for split in range(1, len(expected)):
                reader = OscStream(form)
                self.assertEqual(list(reader.feed(expected[:split])), [])
                self.assertEqual(list(reader.feed(expected[split:] + expected)), [data, data])
            reader = OscStream(form)
            self.assertEqual([v for c in expected for v in reader.feed(bytes([c]))], [data])
        for form, raw in [
            ("length", b"\x00\x00\x00\x00"),
            ("length", b"\x00\x00\x00\x09"),
            ("length", b"\x00\x10\x00\x00"),
            ("slip", b"\xc0\xdb\x00"),
            ("slip", b"\xc0abc\xc0"),
            ("slip", b"x" * (OSC_LIMIT + 1)),
        ]:
            with self.assertRaises(ValueError):
                list(OscStream(form).feed(raw))

    def test_cli_keeps_udp_passive_and_subscription_explicit(self):
        args = ["--desk", "eos", "--source", HOST]
        _, desk = parse_args(args + ["--listen", "8099"])
        self.assertEqual(desk.queries(0), [])
        self.assertNotIn("stream", desk.snapshot(0))
        _, desk = parse_args(args + ["--eos-tcp", "3032", "--framing", "length"])
        self.assertFalse(desk.watch_focus)
        self.assertEqual(desk.snapshot(0)["stream"]["port"], 3032)
        _, desk = parse_args(args + ["--eos-tcp", "3032", "--framing", "length", "--patch", "5", "0"])
        self.assertEqual(desk.snapshot(0)["stream"]["watchPatch"], {"channel": 5, "part": 0})
        for invalid in [
            ["--listen", "8099", "--patch", "1", "1"],
            ["--eos-tcp", "3032", "--framing", "length", "--patch", "0", "0"],
            ["--eos-tcp", "3032", "--framing", "length", "--patch", "1", "-1"],
            ["--eos-tcp", "3032", "--framing", "length", "--pat", "1", "1"],
            ["--listen", "8099", "--watch-focus"],
            ["--eos-tcp", "3032"],
            ["--eos-tcp", "0", "--framing", "length"],
            ["--eos-tcp", "3032", "--framing", "slip", "--eos-query", "8000"],
            ["--eos-tcp", "3032", "--framing", "slip", "--desk", "ma3"],
        ]:
            with self.assertRaises(SystemExit), redirect_stderr(StringIO()):
                parse_args(args + invalid)

    @staticmethod
    def receive(peer, reader):
        while True:
            data = peer.recv(8192)
            if not data:
                return
            for packet in reader.feed(data):
                yield decode_osc(packet)[0]

    def test_eos_tcp_reconnect_isolates_echo_metadata_and_observations(self):
        for framing in ("length", "slip"):
            with self.subTest(framing=framing), socket.socket() as eos:
                eos.bind((HOST, 0))
                eos.listen(1)
                eos.settimeout(4)
                stop = threading.Event()
                desk = Desk(
                    "eos",
                    HOST,
                    eos_query=eos.getsockname()[1],
                    framing=framing,
                    watch_focus=True,
                    patch=(17, 1),
                )
                worker = threading.Thread(target=monitor_tcp, args=(desk, HOST, stop))
                worker.start()
                previous = None
                try:
                    for generation in (1, 2):
                        with eos.accept()[0] as peer:
                            peer.settimeout(2)
                            messages = self.receive(peer, OscStream(framing))
                            request = next(messages)
                            self.assertEqual(request["path"], "/eos/ping")
                            reply = framed(encode_osc("/eos/out/ping", "s", request["args"]), framing)
                            with desk.lock:
                                state = desk.snapshot(time.monotonic())
                            self.assertEqual(state["stream"]["connection"], generation)
                            self.assertEqual(state["stream"]["state"], "connected")
                            self.assertEqual(state["rows"], [])
                            self.assertEqual(state["status"], "waiting")
                            self.assertNotIn("patch", state)
                            if previous:
                                self.assertNotEqual(reply, previous)
                                peer.sendall(previous)
                            peer.sendall(reply[:3])
                            peer.sendall(reply[3:])
                            for expected in (
                                "/eos/get/session",
                                "/eos/get/version",
                                "/eos/get/patch/17/1",
                                FOCUS,
                            ):
                                request = next(messages)
                                self.assertEqual(request["path"], expected)
                                self.assertEqual(request["args"], [1] if expected == FOCUS else [])
                            payload = b"".join(
                                framed(encode_osc(*data), framing)
                                for data in [
                                    (PATCH + "list/0/21", TYPES, VALUES),
                                    ("/eos/out/get/version", "s", ["peer"]),
                                    ("/eos/out/param/pan", "fff", [-6, -10, 10]),
                                ]
                            )
                            peer.sendall(payload)
                            for _ in range(100):
                                with desk.lock:
                                    state = desk.snapshot(time.monotonic())
                                if len(state["rows"]) == 2:
                                    break
                                time.sleep(0.005)
                            self.assertEqual(state["status"], "responding")
                            self.assertEqual(state["patch"]["label"], "House")
                            self.assertEqual(state["ignored"], generation - 1)
                            self.assertEqual(state["stream"]["failures"], generation - 1)
                            self.assertEqual([r["kind"] for r in state["rows"]], ["Parameter", "Version"])
                            previous = reply
                            if generation == 2:
                                stop.set()
                                goodbye = next(messages)
                                self.assertEqual((goodbye["path"], goodbye["args"]), (FOCUS, [0]))
                            else:
                                # Drop mid-message. No state or partial bytes may cross connections.
                                peer.sendall(payload[:3])
                finally:
                    stop.set()
                    worker.join(3)
                self.assertFalse(worker.is_alive())
                state = desk.snapshot(time.monotonic())
                self.assertEqual(state["stream"]["state"], "stopped")
                self.assertEqual(state["rows"], [])


if __name__ == "__main__":
    unittest.main()
