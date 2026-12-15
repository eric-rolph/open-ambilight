"""ArtTimeCode sender interoperability with a local sink and no external network."""

import io
import json
from pathlib import Path
import socket
import sys
from contextlib import nullcontext, redirect_stderr
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

from scripts import clock_send as clock

CFG = dict(
    version=1,
    protocol="artnet",
    source="127.0.0.2",
    bind="127.0.0.3",
    stream=7,
    rate="29.97df",
    start="00:01:00;02",
)


class ClockSender(unittest.TestCase):
    def test_transmit_needs_the_complete_explicit_flag(self):
        for flag in ["--s", "--se", "--sen"]:
            with patch.object(sys, "argv", ["clock_send", "example.json", "--frames", "2", flag]), \
                    patch.object(Path, "open") as reading, patch.object(socket, "socket") as udp, \
                    redirect_stderr(io.StringIO()) as output, self.assertRaises(SystemExit):
                clock.main()
            self.assertIn("unrecognized arguments", output.getvalue())
            reading.assert_not_called()
            udp.assert_not_called()

    def test_boundaries(self):
        cfg, start = clock.parse(json.dumps(CFG).encode())
        self.assertEqual(start, 1800)
        self.assertEqual(clock.packet(cfg, start), b"Art-Net\x00\x00\x97\x00\x0e\x00\x07\x02\x00\x01\x00\x02")
        for f, fields in [(-1, [29, 59, 59, 23]), (17982, [0, 0, 10, 0]), (2589408, [0, 0, 0, 0])]:
            self.assertEqual(list(clock.packet(cfg, f)[14:18]), fields)
        for rate in ["24", "25", "30"]:
            item = dict(cfg, rate=rate, start="00:00:00:00")
            self.assertEqual(list(clock.packet(item, int(rate) * 86400)[14:18]), [0, 0, 0, 0])

    def test_offline_default_and_validation(self):
        for change in [
            dict(stream=True),
            dict(start="00:01:00;01"),
            dict(rate="29.97"),
            dict(bind="224.1.1.1"),
            dict(unexpected=2),
            dict(start="24:59:00;00"),
        ]:
            with self.assertRaises(ValueError):
                clock.parse(json.dumps({**CFG, **change}).encode())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "test.json"
            path.write_text(json.dumps(CFG))
            with (
                patch.object(sys, "argv", ["clock_send", str(path), "--frames", "300"]),
                patch.object(socket, "socket") as udp,
            ):
                clock.main()
                udp.assert_not_called()
        with self.assertRaises(ValueError):
            clock.endpoints(CFG, "127.0.0.2/8", "127.0.0.4")
        with self.assertRaises(ValueError):
            clock.endpoints(CFG, "127.0.0.2/30", "127.0.0.3")

    def test_loopback(self):
        with (
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as rx,
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx,
        ):
            rx.bind(("127.0.0.1", 0))
            rx.settimeout(0.5)
            tx.connect(rx.getsockname())
            # Do not assert OS scheduling precision on a shared runner.
            clock.play(CFG, 1799, 2, tx.send, iter([0, 0, 34000000]).__next__)
            self.assertEqual(rx.recv(64)[14:], bytes([29, 59, 0, 0, 2]))
            self.assertEqual(rx.recv(64)[14:], bytes([2, 0, 1, 0, 2]))

    def test_lateness_aborts_instead_of_catch_up(self):
        emitted = []
        with self.assertRaises(TimeoutError):
            clock.play(CFG, 0, 20, emitted.append, iter([0, 0, 200000000]).__next__)
        self.assertEqual(len(emitted), 1)

    def test_mtc_locate_and_escapes(self):
        ticks = [0]
        emitted = []

        def sleep(seconds):
            ticks[0] += round(seconds * 1e9)

        clock.mtc(CFG, 1798, 4, 12, emitted.append, lambda: ticks[0], sleep)
        self.assertEqual(emitted[0], bytes([240, 127, 12, 1, 1, 64, 0, 59, 28, 247]))
        self.assertEqual([b[1] for b in emitted[9:]], [2, 16, 32, 48, 65, 80, 96, 116])
        self.assertTrue(all(b[0] == 241 for b in emitted[1:]))
        self.assertEqual(ticks[0], 250000000 + (15 * 1001000000000 // 120000))
        with self.assertRaises(ValueError):
            clock.mtc(CFG, 0, 3, 12, emitted.append)
        with self.assertRaises(TimeoutError):
            clock.mtc(CFG, 0, 2, 12, emitted.append, iter([0, 100000000]).__next__, sleep)

    def test_cli_exact_unique_midi_route(self):
        messages = []
        mock = SimpleNamespace(
            get_output_names=lambda: ["test sink"],
            open_output=lambda name, autoreset: nullcontext(SimpleNamespace(send=messages.append)),
            Message=SimpleNamespace(from_bytes=bytes),
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "test.json"
            path.write_text(json.dumps(CFG))
            with (
                patch.dict(sys.modules, {"mido": mock}),
                patch.object(
                    sys,
                    "argv",
                    [
                        "clock_send",
                        str(path),
                        "--frames",
                        "2",
                        "--device",
                        "12",
                        "--midi-port",
                        "test sink",
                        "--groups",
                        "1234ABCD",
                    ],
                ),
            ):
                clock.main()
                self.assertEqual(messages, [])
                sys.argv.append("--send")
                # Keep the mocked route deterministic on a loaded runner.
                real = clock.mtc
                ticks = [0]

                def pause(s):
                    ticks[0] += round(s * 1e9)

                def simulated(*args, **kwargs):
                    real(*args, **kwargs, now=lambda: ticks[0], sleep=pause)

                with patch.object(clock, "mtc", simulated):
                    clock.main()
                self.assertEqual(len(messages), 10)
                self.assertEqual(messages[1], bytes([240, 127, 12, 1, 2, 1, 2, 3, 4, 10, 11, 12, 13, 0, 247]))
                mock.get_output_names = lambda: ["test sink", "test sink"]
                with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    clock.main()
                self.assertEqual(len(messages), 10)
