"""Strip wire checks. HTTP and serial use memory, UDP stays on IPv4 loopback."""

import io
import json
import socket
import struct
import threading
import unittest
from unittest.mock import Mock, patch

import bridge


class Request:
    def __init__(self, data):
        self.stream = io.BytesIO(data)
        self.response = bytearray()
        self.timeouts = []

    def makefile(self, *_args):
        return self.stream

    def settimeout(self, timeout):
        self.timeouts.append(timeout)

    def sendall(self, data):
        self.response.extend(data)


class StripProtocols(unittest.TestCase):
    def setUp(self):
        self.serial = bridge.SerialBridge()
        self.serial._ser = Mock(is_open=True)
        self.serial._ser.write.side_effect = len
        self.wled = self.receiver(bridge.WledUdpBridge)
        self.ddp = self.receiver(bridge.DdpBridge)
        self.disabled = Mock(connected=False)
        self.handler = bridge.make_handler(
            ".", self.serial, self.disabled, self.disabled, self.wled, self.ddp,
            *([self.disabled] * 8), "http://localhost:8080", 8080,
        )

    def receiver(self, sender):
        udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.addCleanup(udp.close)
        udp.bind(("127.0.0.1", 0))
        udp.settimeout(1)
        driver = sender(*udp.getsockname())
        self.addCleanup(driver.close)
        driver.receive = lambda: udp.recv(65535)
        return driver

    def post(self, raw, width=None, content_type="application/octet-stream", length=None):
        header = "" if width is None else f"X-Bytes-Per-Pixel: {width}\r\n"
        req = Request((f"POST /api/frame HTTP/1.1\r\nHost: localhost:8080\r\n"
                       f"Content-Type: {content_type}\r\n{header}"
                       f"Content-Length: {length if length is not None else len(raw)}\r\n\r\n").encode() + raw)
        self.handler(req, ("127.0.0.1", 49555), object())
        headers, payload = req.response.split(b"\r\n\r\n", 1)
        return int(headers.split()[1]), json.loads(payload)

    def test_http_rgb_120_pixel_fanout_and_blackout(self):
        # A red/green/blue chase and its matching release on all three transports.
        for sequence, rgb in enumerate((b"\xff\0\0\0\xff\0\0\0\xff" * 40, bytes(360)), 1):
            self.assertEqual(self.post(rgb), (200, {"ok": True, "leds": 120}))
            self.assertEqual(self.serial._ser.write.call_args.args, (b"Ada\x00\x77\x22" + rgb,))
            self.assertEqual(self.wled.receive(), b"\x02\x05" + rgb)
            self.assertEqual(self.ddp.receive(), bytes([0x41, sequence]) + b"\x0b\x01\0\0\0\0\x01\x68" + rgb)

    def test_http_rgbw_preserves_white_and_tpm2_counts_bytes(self):
        self.serial.protocol = "tpm2"
        rgbw = b"\x00\x01\x36\xff" * 120
        payload = json.dumps({"pixels": [[-1, 1, 54, 300]] * 120}).encode()
        self.assertEqual(self.post(payload, 4, "application/json"), (200, {"ok": True, "leds": 120}))
        self.assertEqual(self.serial._ser.write.call_args.args, (b"\xc9\xda\x01\xe0" + rgbw + b"\x36",))
        self.assertEqual(self.wled.receive(), b"\x03\x05" + rgbw)
        self.assertEqual(self.ddp.receive(), bytes.fromhex("41011b010000000001e0") + rgbw)

    def test_serial_high_byte_checksum_and_maximum_tpm2_size(self):
        rgb = b"\x01\x02\x03" * 490
        self.assertEqual(self.serial.send_frame(rgb), 490)
        self.assertEqual(self.serial._ser.write.call_args.args, (b"Ada\x01\xe9\xbd" + rgb,))
        self.serial.protocol = "tpm2"
        self.assertEqual(self.serial.send_frame(bytes(65535)), 21845)
        self.assertEqual(self.serial._ser.write.call_args.args, (b"\xc9\xda\xff\xff" + bytes(65535) + b"\x36",))
        with self.assertRaisesRegex(ValueError, "65535"):
            self.serial.send_frame(bytes(65536), 4)
        self.assertEqual(self.serial._ser.write.call_count, 2)

    def test_partial_write_cannot_acknowledge_success(self):
        self.serial._ser.write.side_effect = lambda packet: len(packet) - 1
        status, body = self.post(b"\xff\x80\x01")
        self.assertEqual(status, 502)
        self.assertIn("serial", body["error"])

    def test_reject_before_any_mirror_writes(self):
        self.disabled.connected = True
        self.serial.protocol = "tpm2"
        invalid = [
            (bytes(4), 3), (bytes(3), 4), (bytes(6), 2), (bytes(65536), 4),
            (bytes(6), 3, "application/octet-stream", 9),
            (b'{"pixels":[]}', 3, "application/json"),
            (b'{"pixels":[[1,2],[3]]}', 3, "application/json"),
            (b'{"pixels":[[1,2,3,4]]}', 3, "application/json"),
        ]
        for args in invalid:
            with self.subTest(length=len(args[0]), width=args[1]):
                self.assertEqual(self.post(*args)[0], 400)
        self.disabled.send_frame.assert_not_called()
        self.serial._ser.write.assert_not_called()

    def test_reject_fragmented_pixels_on_direct_drivers(self):
        for driver in (self.serial, self.wled, self.ddp):
            for bpp in (0, 2, 3, 4):
                with self.subTest(driver=type(driver).__name__, bpp=bpp):
                    self.assertEqual(driver.send_frame(bytes(7), bpp), 0)
        self.serial._ser.write.assert_not_called()

    def test_wled_direct_and_numbered_boundaries(self):
        # https://kno.wled.ge/interfaces/udp-realtime/
        self.assertEqual(bridge.WledUdpBridge().port, 21324)
        for count, bpp in [(490, 3), (491, 3), (367, 4), (368, 4), (979, 4)]:
            with self.subTest(count=count, bpp=bpp):
                raw = b"".join(bytes([i % 256, i // 256, 240, 30])[:bpp] for i in range(count))
                self.assertEqual(self.wled.send_frame(raw, bpp), count)
                if (count, bpp) in ((490, 3), (367, 4)):
                    self.assertEqual(self.wled.receive(), bytes([bpp-1, 5]) + raw)
                    continue
                rgb = bytearray()
                for start in range(0, count, 489):
                    packet = self.wled.receive()
                    self.assertEqual(packet[:4], b"\x04\x05" + start.to_bytes(2, "big"))
                    self.assertEqual(len(packet), 4 + 3 * min(489, count - start))
                    rgb.extend(packet[4:])
                # DNRGB has no white slot. Mix it into RGB, saturating each component.
                expected = raw if bpp == 3 else bytes(min(c + 30, 255)
                                                       for i, c in enumerate(raw) if i % 4 != 3)
                self.assertEqual(rgb, expected)

    def test_ddp_byte_offsets_types_and_last_packet_push(self):
        self.assertEqual(bridge.DdpBridge().port, 4048)
        for bpp, kind in ((3, 0x0b), (4, 0x1b)):
            for size in (1440, 1440 + bpp, 2880, 2880 + bpp):
                with self.subTest(width=bpp, bytes=size):
                    raw = bytes(i % 251 for i in range(size))
                    self.assertEqual(self.ddp.send_frame(raw, bpp), size // bpp)
                    for start in range(0, size, 1440):
                        packet = self.ddp.receive()
                        flags, seq, fmt, destination, offset, length = struct.unpack(">BBBBIH", packet[:10])
                        chunk = raw[start:start + 1440]
                        self.assertEqual(flags, 0x41 if start + len(chunk) == size else 0x40)
                        self.assertIn(seq, range(1, 16))
                        self.assertEqual((fmt, destination, offset, length), (kind, 1, start, len(chunk)))
                        self.assertEqual(packet[10:], chunk)

    def test_ddp_nonzero_sequence_wraps(self):
        for seq in [*range(1, 16), 1, 2]:
            self.ddp.send_frame(bytes(3))
            self.assertEqual(self.ddp.receive()[1], seq)

    def test_frame_output_isolation_delivers_to_remaining_outputs_on_failure(self):
        self.serial._ser.write.side_effect = OSError("serial unplugged")
        rgb = b"\x11\x22\x33\x44\x55\x66"
        status, body = self.post(rgb)
        self.assertEqual(status, 502)
        self.assertIn("serial unplugged", body["error"])
        # Downstream outputs must still receive the frame without dropping.
        self.assertEqual(self.wled.receive(), b"\x02\x05" + rgb)
        self.assertEqual(self.ddp.receive()[10:], rgb)

    def test_json_control_endpoints_bounds_timeout_and_transfer_encoding(self):
        openrgb = Mock(connected=True, target_label="RAM")
        state_store = bridge.BridgeStateStore()
        handler = bridge.make_handler(
            ".", self.disabled, self.disabled, openrgb,
            *([self.disabled] * 8), state_store, self.disabled, "http://localhost:8080", 8080,
        )

        def post_path(path, body, *, content_length=None, extra_headers=""):
            cl = len(body) if content_length is None else content_length
            raw = (
                f"POST {path} HTTP/1.1\r\nHost: localhost:8080\r\n"
                f"Content-Type: application/json\r\nContent-Length: {cl}\r\n{extra_headers}\r\n"
            ).encode() + body
            req = Request(raw)
            handler(req, ("127.0.0.1", 49556), object())
            headers, payload = req.response.split(b"\r\n\r\n", 1)
            return int(headers.split()[1]), json.loads(payload), req.timeouts

        for path in ("/api/state", "/api/alert", "/api/openrgb/select"):
            status, body, timeouts = post_path(path, b"{}", extra_headers="Transfer-Encoding: chunked\r\n")
            self.assertEqual(status, 400)
            self.assertIn("Transfer-Encoding", body["error"])
            self.assertEqual(timeouts, [])

            status, body, timeouts = post_path(path, b"{}", content_length=16385)
            self.assertEqual(status, 400)
            self.assertIn("length", body["error"])
            self.assertEqual(timeouts, [])

            status, body, timeouts = post_path(path, b"{}", content_length=-1)
            self.assertEqual(status, 400)
            self.assertEqual(timeouts, [])

        for path, payload in (
            ("/api/state", b'{"brightness": 0.5}'),
            ("/api/alert", b'{"color": "#ff0000", "duration": 1000}'),
            ("/api/openrgb/select", b'{"device_index": 1, "zone_index": 2}'),
        ):
            status, body, timeouts = post_path(path, payload)
            self.assertEqual(status, 200, body)
            self.assertTrue(body["ok"])
            self.assertEqual(timeouts, [2])
        openrgb.select_target.assert_called_once_with(1, 2)

        # Boundary 16384 bytes succeeds on /api/state
        padded = json.dumps({"mode": "a" * 16300}).encode()
        padded = padded + b" " * (16384 - len(padded))
        status, body, timeouts = post_path("/api/state", padded)
        self.assertEqual(status, 200, body)
        self.assertEqual(timeouts, [2])

    def test_monotonic_throttling_and_ha_in_flight_lock(self):
        with patch.object(bridge.time, "monotonic", side_effect=[0.01, 0.04, 0.12]):
            govee = bridge.GoveeLanBridge(None, 4003)
            govee.ip = "127.0.0.1"
            govee._sock = Mock()
            self.assertEqual(govee.send_frame(b"\xff\x00\x00"), 1)
            self.assertEqual(govee.send_frame(b"\x00\xff\x00"), 1)
            self.assertEqual(govee.send_frame(b"\x00\x00\xff"), 1)
            self.assertEqual(govee._sock.sendto.call_count, 2)

        with patch.object(bridge.time, "monotonic", side_effect=[0.01, 0.03, 0.08]):
            lifx = bridge.LifxLanBridge(None, 56700)
            lifx.ip = "127.0.0.1"
            lifx._sock = Mock()
            self.assertEqual(lifx.send_frame(b"\xff\x00\x00"), 1)
            self.assertEqual(lifx.send_frame(b"\x00\xff\x00"), 1)
            self.assertEqual(lifx.send_frame(b"\x00\x00\xff"), 1)
            self.assertEqual(lifx._sock.sendto.call_count, 2)

        ha = bridge.HomeAssistantBridge("http://127.0.0.1:8123", "tok", "light.desk")
        started = threading.Event()
        release = threading.Event()

        class FakeResp:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        def fake_urlopen(_req, timeout=None):
            started.set()
            release.wait(2)
            return FakeResp()

        with patch.object(bridge.urllib.request, "urlopen", side_effect=fake_urlopen):
            with patch.object(bridge.time, "monotonic", return_value=10.0):
                self.assertEqual(ha.send_frame(b"\xff\x00\x00"), 1)
                self.assertTrue(started.wait(1))
                # Concurrent send while _in_flight is True must be dropped cleanly
                self.assertEqual(ha.send_frame(b"\x00\xff\x00"), 0)
            release.set()
            # Wait briefly for worker thread finally block to release lock
            for _ in range(50):
                with ha._lock:
                    if not ha._in_flight:
                        break
                threading.Event().wait(0.01)
            with ha._lock:
                self.assertFalse(ha._in_flight)
            # After completion and past 0.25s cooldown, next send succeeds
            with patch.object(bridge.time, "monotonic", return_value=10.3):
                started.clear()
                self.assertEqual(ha.send_frame(b"\x00\x00\xff"), 1)
                self.assertTrue(started.wait(1))

