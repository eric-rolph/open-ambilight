"""Strip wire checks. HTTP and serial use memory, UDP stays on IPv4 loopback."""

import io
import json
import socket
import struct
import unittest
from unittest.mock import Mock

import bridge


class Request:
    def __init__(self, data):
        self.stream = io.BytesIO(data)
        self.response = bytearray()

    def makefile(self, *_args):
        return self.stream

    def settimeout(self, _timeout):
        pass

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
