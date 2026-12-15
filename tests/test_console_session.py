"""OSC compatibility and isolated transport exercises. No external network or equipment."""

from http.client import HTTPConnection
import json
import socket
import threading
import time
import unittest

from scripts.console_session import Desk, ORIGIN, monitor, server
from scripts.show_protocols import decode_osc, encode_osc


HOST = "127.0.0.1"


class Feedback(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
