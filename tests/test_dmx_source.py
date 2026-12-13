"""Studio DMX source binding. Packets go only to mocks. The bind-only test uses loopback."""

import argparse
import socket
import struct
import unittest
from unittest.mock import MagicMock, call, patch

import bridge


def options(source="127.0.0.1", artnet="192.0.2.11", sacn="192.0.2.12"):
    return argparse.Namespace(
        studio_dmx=True,
        dmx_source_ip=source,
        artnet_ip=artnet,
        sacn_ip=sacn,
        artnet_universe=0,
        sacn_universe=1,
    )


class TestDmxSource(unittest.TestCase):
    def test_default_keeps_both_sockets_unbound(self):
        for args in (options(None), options()):
            if args.dmx_source_ip:
                del args.dmx_source_ip  # Callers constructing the older CLI namespace.
            sinks = [MagicMock(), MagicMock()]
            with patch.object(bridge.socket, "socket", side_effect=sinks):
                bridge._dmx_outputs(args)
            for udp in sinks:
                udp.bind.assert_not_called()
                udp.setsockopt.assert_not_called()
                udp.sendto.assert_not_called()

    def test_each_configured_output_binds_before_studio_sends(self):
        args = options("192.0.2.4")
        art, sacn = MagicMock(), MagicMock()
        with patch.object(bridge.socket, "socket", side_effect=[art, sacn]) as create:
            desk = bridge.StudioDmx(*bridge._dmx_outputs(args))
            for sink in (art, sacn):
                self.assertEqual(sink.method_calls, [
                    call.bind((args.dmx_source_ip, 0)),
                    call.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(args.dmx_source_ip)),
                ])
            token = desk.request(bridge.STUDIO_ROUTE + "/open", "open", b"")["token"]
            frame = struct.pack(">4sHHH", b"OAD1", 1, 0, 1) + bytes(512)
            desk.request(bridge.STUDIO_ROUTE, token, frame)
            self.assertEqual(create.call_count, 2)
            self.assertEqual(art.sendto.call_args.args[1], (args.artnet_ip, 6454))
            self.assertEqual(sacn.sendto.call_args.args[1], (args.sacn_ip, 5568))

    def test_disabled_output_creates_no_socket(self):
        for args in (options(artnet=None), options(sacn=None)):
            with patch.object(bridge.socket, "socket") as create:
                art, sacn = bridge._dmx_outputs(args)
                create.assert_called_once_with(socket.AF_INET, socket.SOCK_DGRAM)
                create.return_value.bind.assert_called_once_with(("127.0.0.1", 0))
                self.assertEqual(art.connected, bool(args.artnet_ip))
                self.assertEqual(sacn.connected, bool(args.sacn_ip))

    def test_rejects_ambiguous_or_nonlocal_forms_before_opening_sockets(self):
        with patch.object(bridge.socket, "socket") as create:
            for ip in ("", "localhost", "0.0.0.0", "0.1.2.3", "::1", "192.0.2.1/24",
                       "239.255.0.1", "255.255.255.255", "127.1", "127.0.0.1:1"):
                with self.subTest(address=ip), self.assertRaisesRegex(SystemExit, "--dmx-source-ip"):
                    bridge._dmx_outputs(options(ip))
            with self.assertRaisesRegex(SystemExit, "--artnet-ip or --sacn-ip"):
                bridge._dmx_outputs(options(artnet=None, sacn=None))
            create.assert_not_called()

    def test_unavailable_address_aborts_startup_without_other_hardware_or_fallback(self):
        args = options()
        udp = MagicMock()
        udp.bind.side_effect = OSError("adapter address unavailable")
        with (
            patch.object(bridge.socket, "socket", return_value=udp) as create,
            patch.object(bridge.socket, "gethostbyname", side_effect=lambda ip: ip),
            patch.object(bridge, "SerialBridge") as serial,
            self.assertRaisesRegex(SystemExit, "--dmx-source-ip 127.0.0.1"),
        ):
            bridge.start_server(args)
        serial.assert_not_called()
        self.assertEqual(create.call_count, 1)
        udp.close.assert_called_once_with()
        udp.sendto.assert_not_called()

    def test_secondary_failure_closes_both_sockets(self):
        for operation in ("bind", "setsockopt"):
            art, sacn = MagicMock(), MagicMock()
            getattr(sacn, operation).side_effect = OSError("unavailable")
            with (
                self.subTest(operation=operation),
                patch.object(bridge.socket, "socket", side_effect=[art, sacn]),
                self.assertRaisesRegex(SystemExit, "Cannot bind --dmx-source-ip"),
            ):
                bridge._dmx_outputs(options())
            for udp in (art, sacn):
                udp.close.assert_called_once_with()
                udp.sendto.assert_not_called()

    def test_real_loopback_binding_only(self):
        outputs = bridge._dmx_outputs(options(artnet="127.0.0.1", sacn="127.0.0.1"))
        for sender in outputs:
            self.addCleanup(sender.close)
        for sender in outputs:
            self.assertEqual(sender._sock.getsockname()[0], "127.0.0.1")
            self.assertEqual(
                sender._sock.getsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, 4),
                socket.inet_aton("127.0.0.1"),
            )
