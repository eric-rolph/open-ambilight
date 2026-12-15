"""Output-only USB Pro checks with synthetic DMX, no OS serial device or network."""
import argparse
import io
import struct
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import bridge


ROUTE = bridge.STUDIO_ROUTE
# Include both delimiter bytes and a nonzero slot 512. The six held slots
# cross a mask byte boundary, with a dimmer and shutter in between.
LIVE = b"\x7e\xe7\x12\x34\x00\x00\x0f\xff\x00\x56\x78" + bytes(500) + b"\xe7"
DARK = LIVE[:4] + bytes(5) + LIVE[9:11] + bytes(501)
FRAME = struct.pack(">4sHHH", b"OAD2", 1, 0, 7) + LIVE + b"\x0f\x06" + bytes(62)


def label6(slots):
    return struct.pack("<BBHB", 0x7E, 6, len(slots) + 1, 0) + slots + b"\xe7"


def options(**overrides):
    args = dict(studio_dmx=True, dmx_usb_pro="COM5", artnet_ip=None, sacn_ip=None,
                artnet_universe=0, sacn_universe=1)
    return argparse.Namespace(**{**args, **overrides})


class DmxUsbProTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(bridge.socket, "socket", side_effect=AssertionError("Unexpected network")))
        self.serial = Mock(return_value=io.BytesIO())
        self.enterContext(patch.dict(sys.modules, {"serial": SimpleNamespace(Serial=self.serial)}))

    def connect(self):
        usb = bridge.DmxUsbPro("COM5", 7)
        self.addCleanup(usb.close)
        desk = bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), usb=usb)
        hello = desk.request(ROUTE + "/open", "open", b"")
        self.assertEqual(hello["version"], 1)
        self.assertTrue(hello["holdMask"])
        self.assertEqual(hello["outputs"], ["ENTTEC DMX USB Pro · U7"])
        self.assertEqual((hello["maxUniverse"], hello["maxUniverses"], hello["usbUniverse"]), (7, 1, 7))
        return desk, hello["token"]

    def test_cli_requires_opt_in_and_exact_local_port(self):
        server = self.enterContext(patch.object(bridge, "_serve"))
        bridge.start_server(options(studio_dmx=False, dmx_usb_pro=None))
        server.assert_called_once()
        server.reset_mock()
        for change in (
            {"studio_dmx": False}, {"dmx_usb_pro": None, "dmx_usb_universe": 7},
            {"dmx_usb_pro": ""}, {"dmx_usb_pro": "socket://example.invalid:5000"},
            {"dmx_usb_pro": "/tmp/show"}, {"dmx_usb_universe": 0}, {"dmx_usb_universe": 32769},
            {"studio_routes": "routes.json"}, {"studio_atmosphere": "haze-2dx:8:1"},
            {"serial_port": "COM5"}, {"artnet_ip": "127.0.0.1"}, {"sacn_ip": "127.0.0.1"},
            {"dmx_source_ip": "127.0.0.1"}, {"artnet_universe": 4}, {"sacn_universe": 3},
        ):
            with self.subTest(change=change), self.assertRaises(SystemExit):
                bridge.start_server(options(**change))
        self.serial.assert_not_called()
        server.assert_not_called()

    def test_server_error_releases_port_and_defaults_to_u1(self):
        with patch.object(bridge, "_serve", side_effect=OSError("port in use")) as server:
            with self.assertRaisesRegex(OSError, "port in use"):
                bridge.start_server(options())
        self.assertEqual(server.call_args.kwargs["usb"].universe, 1)
        self.serial.assert_called_once_with("COM5", baudrate=57600, timeout=0, write_timeout=0.25, exclusive=True)
        self.assertTrue(self.serial.return_value.closed)

    def test_missing_dependency_or_busy_port_never_starts_a_session(self):
        server = self.enterContext(patch.object(bridge, "_serve"))
        with patch.dict(sys.modules, {"serial": None}), self.assertRaisesRegex(SystemExit, "pyserial"):
            bridge.start_server(options())
        self.serial.side_effect = OSError("port busy")
        with self.assertRaisesRegex(SystemExit, "port busy"):
            bridge.start_server(options())
        server.assert_not_called()

    def test_shutdown_failure_attempts_all_dark_frames_without_rearming(self):
        port = self.serial.return_value = Mock()
        port.write.side_effect = [518, OSError(), OSError(), OSError()]
        desk, token = self.connect()
        desk.request(ROUTE, token, FRAME)
        with self.assertRaisesRegex(OSError, "Output state unknown"):
            desk.request(ROUTE + "/stop", token, b"")
        self.assertEqual([c.args[0] for c in port.write.call_args_list], [label6(LIVE)] + [label6(DARK)] * 3)
        with self.assertRaisesRegex(OSError, "restart"):
            desk.request(ROUTE + "/open", "open", b"")

    def test_legacy_pose_and_custom_mask_survive_stop_loss_or_shutdown(self):
        old = struct.pack(">4sHHH", b"OAD1", 1, 1, 7) + LIVE + struct.pack(">HH", 0, 0)
        for end in ("stop", "loss", "shutdown"):
            with self.subTest(end=end):
                stream = self.serial.return_value = io.BytesIO()
                desk, token = self.connect()
                data, dark = (old, LIVE[:4] + bytes(508)) if end == "stop" else (FRAME, DARK)
                self.assertEqual(stream.getvalue(), b"")
                desk.request(ROUTE, token, data)
                self.assertEqual(stream.getvalue(), label6(LIVE))
                if end == "stop":
                    desk.request(ROUTE + "/stop", token, b"")
                elif end == "loss":
                    desk._last_input -= bridge.STUDIO_TIMEOUT + 0.1
                    desk.expire()
                else:
                    desk.expire(closing=True)
                self.assertEqual(stream.getvalue(), label6(LIVE) + label6(dark) * 3)
                with self.assertRaises(ValueError if end == "shutdown" else PermissionError):
                    desk.request(ROUTE, token, data)

    def test_no_implicit_routing_truncation_or_second_writer(self):
        desk, token = self.connect()
        with self.assertRaises(ValueError):
            desk.request(ROUTE + "/open", "open", b"")
        with self.assertRaises(PermissionError):
            desk.request(ROUTE, "wrong", FRAME)
        for universes in ((1,), (8,), (1, 7), (7, 8)):
            bad = struct.pack(">4sHH", b"OAD1", len(universes), 0)
            bad += b"".join(struct.pack(">H", u) + LIVE for u in universes)
            with self.subTest(universes=universes), self.assertRaisesRegex(ValueError, "only U7"):
                desk.request(ROUTE, token, bad)
        with self.assertRaises(ValueError):
            desk.request(ROUTE, token, FRAME[:-1])
        self.assertEqual(self.serial.return_value.getvalue(), b"")

    def test_short_or_failed_write_attempts_blackout_and_latches_failure(self):
        for failure in (514, OSError("lost port")):
            with self.subTest(failure=failure):
                port = self.serial.return_value = Mock()
                port.write.side_effect = [failure, 518, 518, 518]
                desk, token = self.connect()
                with self.assertRaisesRegex(OSError, "Output state unknown"):
                    desk.request(ROUTE, token, FRAME)
                self.assertEqual([c.args[0] for c in port.write.call_args_list], [label6(LIVE)] + [label6(DARK)] * 3)
                with self.assertRaises(PermissionError):
                    desk.request(ROUTE, token, FRAME)
                with self.assertRaisesRegex(OSError, "restart"):
                    desk.request(ROUTE + "/open", "open", b"")


class SerialLoopbackTests(unittest.TestCase):
    def test_in_memory_pyserial_loop(self):
        try:
            import serial
        except ImportError:
            self.skipTest("Install pyserial to exercise its in-memory loopback")
        with serial.serial_for_url("loop://", baudrate=57600, timeout=0.5, write_timeout=0.25) as loop:
            with patch.object(serial, "Serial", return_value=loop):
                usb = bridge.DmxUsbPro("/dev/ttyUSB0", 7)
                desk = bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), usb=usb)
                token = desk.request(ROUTE + "/open", "open", b"")["token"]
                desk.request(ROUTE, token, FRAME)
                desk.request(ROUTE + "/stop", token, b"")
                self.assertEqual(loop.read(518 * 4), label6(LIVE) + label6(DARK) * 3)
                self.assertEqual(loop.in_waiting, 0)


if __name__ == "__main__":
    unittest.main()
