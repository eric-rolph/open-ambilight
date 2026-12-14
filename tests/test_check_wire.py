import io
import struct
import unittest
from unittest.mock import patch

from scripts.check_wire import verify


def sample(n):
    channels = bytes([n % 256, 192, 83]) + bytes(509)
    data = b"OAD1" + struct.pack(">HHH", 1, 0, 12) + channels
    return struct.pack(">I", len(data)) + data


class WireTests(unittest.TestCase):
    @patch("socket.socket", side_effect=AssertionError("Tried to open a socket"))
    def test_no_network_during_recovery_and_sequence_wrap(self, socket):
        report = verify(io.BytesIO(b"".join(sample(i) for i in range(1010))))
        self.assertEqual(report["timeouts"], 2)
        self.assertEqual(report["artNetPackets"], 1019)
        self.assertEqual(report["sacnPackets"], 1028)
        self.assertEqual(report["sacnTerminations"], 9)
        self.assertIn("recover", report["artNetFaults"])
        self.assertIn("recover", report["sacnFaults"])
        socket.assert_not_called()

    def test_partial_and_empty_capture(self):
        for data in (b"", b"x", sample(1)[:-5]):
            with self.assertRaises(ValueError):
                verify(io.BytesIO(data))
