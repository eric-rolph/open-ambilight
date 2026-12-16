"""Standalone Follow HTTP and OSC contract. Never contact a live destination."""

import json
import socket
import struct
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts import follow_osc as follow

TARGET = {"slot": 1, "x": 0.2, "depth": 0.7, "height": 1.3, "gain": 1, "diameter": 2.4}
FRAME = json.dumps({"targets": [TARGET]}).encode()
ENDPOINT = "/api/follow/positions"


def unpack(packet):
    return struct.unpack(">28s8s5f", packet)


class FollowRelayTests(unittest.TestCase):
    def test_wire_format_omissions_and_explicit_release(self):
        packets = []
        relay = follow.Relay("preview", packets.append)
        snapshot = follow.positions(FRAME)
        snapshot[8] = snapshot[1]._replace(gain=0.5)
        self.assertEqual(relay.publish(snapshot), 2)
        self.assertEqual(
            packets[0],
            b"/open-ambilight/follow/1\0\0\0\0,fffff\0\0"
            + struct.pack(">5f", 0.2, 0.7, 1.3, 1, 2.4),
        )
        self.assertEqual(
            unpack(packets[1])[0].rstrip(b"\0"), b"/open-ambilight/follow/8"
        )
        self.assertEqual(relay.publish({8: snapshot[8]}), 2)
        self.assertEqual(unpack(packets[2])[-2], 0)
        # A lost target's placeholder coordinates never move its old slot.
        self.assertEqual(relay.publish({8: snapshot[8]._replace(gain=0, x=0.9)}), 1)
        self.assertAlmostEqual(unpack(packets[-1])[2], 0.2)
        self.assertEqual(unpack(packets[-1])[-2], 0)
        self.assertEqual(relay.publish({}), 0)
        self.assertEqual(relay.publish(snapshot), 2)
        self.assertEqual(relay.publish({}), 2)
        self.assertEqual([unpack(p)[-2] for p in packets[-2:]], [0, 0])

    def test_quiet_after_timeout_and_shutdown_without_stale_reactivation(self):
        packets = []
        relay = follow.Relay("preview", packets.append)
        point = follow.positions(FRAME)
        with patch.object(follow.time, "monotonic", return_value=10.0) as now:
            relay.publish(point, 10.0)
            now.return_value = 10.49
            relay.expire()
            self.assertEqual(len(packets), 1)
            now.return_value = 10.5
            relay.expire()
            relay.expire()
            self.assertEqual([unpack(p)[-2] for p in packets], [1, 0])
            with self.assertRaises(ValueError):
                relay.publish(point, 10.0)
            relay.publish({}, 10.5)
            with self.assertRaises(ValueError):
                relay.publish(point, 10.4)
            relay.publish(point)
            relay.close()
            self.assertIsNone(relay.publish(point))
            self.assertEqual([unpack(p)[-2] for p in packets], [1, 0, 1, 0])

    def test_snapshot_is_all_or_nothing_and_strictly_numeric(self):
        for row in [
            {**TARGET, "slot": 2, "port": 1234},
            *(
                {**TARGET, "slot": 2, k: v}
                for k, v in [
                    ("slot", 1),
                    ("slot", True),
                    ("slot", 1.5),
                    ("slot", 0),
                    ("slot", 9),
                    ("x", True),
                    ("x", -0.001),
                    ("depth", 1.1),
                    ("gain", float("nan")),
                    ("gain", float("inf")),
                    ("height", 15.01),
                    ("height", "1.2"),
                    ("diameter", 0),
                    ("diameter", 251),
                ]
            ),
        ]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                follow.positions(json.dumps({"targets": [TARGET, row]}).encode())
        for raw in [
            b"{}",
            b"[]",
            b"null",
            b'{"targets":[],"targets":[]}',
            b'{"targets":[],"host":"localhost"}',
            b'{"targets":{} }',
        ]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                follow.positions(raw)
        self.assertEqual(
            len(
                follow.positions(
                    json.dumps(
                        {"targets": [dict(TARGET, slot=i) for i in range(1, 9)]}
                    ).encode()
                )
            ),
            8,
        )

    def test_destination_is_pinned_by_cli_only(self):
        with patch.object(follow.socket, "socket") as sock:
            with follow.output(None, None) as relay:
                self.assertIsNone(relay.publish(follow.positions(FRAME)))
            for host, port in [
                (None, 1234),
                ("127.0.0.1", None),
                ("0.0.0.0", 9000),
                ("239.1.1.1", 9000),
                ("127.0.0.1", 65536),
            ]:
                with self.assertRaises(ValueError), follow.output(host, port):
                    self.fail("bad output target")
            sock.assert_not_called()
            with follow.output("127.0.0.1", 9000) as relay:
                udp = sock.return_value.__enter__.return_value
                udp.sendto.assert_not_called()
                relay.publish(follow.positions(FRAME))
                self.assertEqual(udp.sendto.call_args.args[-1], ("127.0.0.1", 9000))
                udp.sendto.side_effect = OSError("unavailable")
                with self.assertRaises(OSError):
                    relay.publish(follow.positions(FRAME))
                self.assertFalse(relay.live)


class FollowHTTPTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        assets = root / "assets"
        assets.mkdir()
        (root / "follow.html").write_text(
            '<script src="./assets/follow-X.js"></script>'
        )
        (root / "index.html").write_text("private")
        (assets / "follow-X.js").write_text(
            'new URL("./follow.worker-A.js",import.meta.url)'
        )
        (assets / "follow.worker-A.js").write_text('let model="./vision-B.wasm"')
        (assets / "vision-B.wasm").write_bytes(b"test")
        (assets / "private.js").write_text("not linked")
        self.sent = []
        self.server = self.enterContext(
            follow.FollowServer(0, root, follow.Relay("preview", self.sent.append))
        )
        threading.Thread(
            target=self.server.serve_forever, args=(0.01,), daemon=True
        ).start()
        self.addCleanup(self.server.shutdown)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.headers = {"Origin": self.origin, "Content-Type": "application/json"}

    def fetch(self, path, body=None, headers=None):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=2)
        try:
            conn.request("GET" if body is None else "POST", path, body, headers or {})
            response = conn.getresponse()
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            return response.status, response.read()
        finally:
            conn.close()

    def test_static_graph_and_output_status(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        for path in [
            "/follow.html",
            "/assets/follow-X.js",
            "/assets/follow.worker-A.js",
            "/assets/vision-B.wasm?url",
        ]:
            self.assertEqual(self.fetch(path)[0], 200)
        for path in [
            "/",
            "/assets/",
            "/index.html",
            "/assets/private.js",
            "/assets/../index.html",
            "/assets/%2e%2e/index.html",
        ]:
            self.assertEqual(self.fetch(path)[0], 404)
        status = "/api/follow/status"
        self.assertEqual(
            json.loads(self.fetch(status)[1]),
            {"active": True, "destination": "preview"},
        )
        self.assertEqual(self.fetch(status, headers={"Host": "example.org"})[0], 403)
        self.server.relay = follow.Relay()
        self.assertEqual(
            json.loads(self.fetch(status)[1]), {"active": False, "destination": ""}
        )
        self.assertEqual(self.fetch(ENDPOINT, FRAME, self.headers)[0], 409)
        self.assertEqual(self.sent, [])

    def test_http_to_local_datagram_with_automatic_release(self):
        # Bind the test sink first. Both ends are pinned to IPv4 loopback.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sink:
            sink.bind(("127.0.0.1", 0))
            sink.settimeout(3)
            with follow.output(*sink.getsockname()) as self.server.relay:
                self.assertEqual(self.fetch(ENDPOINT, FRAME, self.headers)[0], 200)
                first = unpack(sink.recv(128))
                release = unpack(sink.recv(128))
                self.assertEqual(first[-2], 1)
                self.assertEqual(release[-2], 0)
                self.assertEqual(release[:-2], first[:-2])
                self.assertEqual(release[-1], first[-1])

    def test_only_same_origin_json_and_fixed_paths(self):
        for headers, expected in [
            ({"Content-Type": "application/json"}, 403),
            ({**self.headers, "Host": "example.org"}, 403),
            ({**self.headers, "Origin": "null"}, 403),
            ({**self.headers, "Origin": self.origin + ".example.org"}, 403),
            ({**self.headers, "Content-Type": "text/plain"}, 415),
            ({**self.headers, "Transfer-Encoding": "chunked"}, 400),
        ]:
            self.assertEqual(self.fetch(ENDPOINT, FRAME, headers)[0], expected)
        self.assertEqual(
            self.fetch(ENDPOINT + "?destination=elsewhere", FRAME, self.headers)[0], 404
        )
        for size in (4097, 6144, 8192):
            status, error = self.fetch(ENDPOINT, b"x" * size, self.headers)
            self.assertEqual(status, 413)
            self.assertEqual(json.loads(error)["error"], "Snapshot too large")
        self.assertEqual(self.fetch(ENDPOINT, b"bad payload", self.headers)[0], 400)
        self.assertEqual(self.sent, [])
        code, body = self.fetch(ENDPOINT, FRAME, self.headers)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body), {"ok": True, "sent": 1})
        self.assertEqual(len(self.sent), 1)
        self.fetch(ENDPOINT, b'{"targets":[]}', self.headers)
        self.assertEqual(unpack(self.sent[-1])[-2], 0)


if __name__ == "__main__":
    unittest.main()
