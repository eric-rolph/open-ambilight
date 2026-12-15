"""Exercise the downloadable Execute DAT with operator doubles and the Studio OSC monitor."""
from pathlib import Path
from types import ModuleType, SimpleNamespace
import unittest

from scripts import show_protocols as wire

SCRIPT = Path(__file__).resolve().parents[1] / "public" / "extras" / "touchdesigner_level.py"
LEVEL = "/open-ambilight/preview/level"


class Value:
    def __init__(self, value):
        self.value = value

    def eval(self):
        return self.value


class PreviewLevel(unittest.TestCase):
    def setUp(self):
        # Load the DAT as text so tests leave no Python bytecode in public downloads.
        self.dat = ModuleType("td_level")
        exec(compile(SCRIPT.read_bytes(), str(SCRIPT), "exec"), self.dat.__dict__)
        self.now = 0
        self.dat.monotonic = lambda: self.now
        self.level = Value(0.25)
        self.par = SimpleNamespace(
            active=Value(True), shared=Value(False), address=Value("127.0.0.1"), port=Value(9000),
            protocol=SimpleNamespace(menuNames=["msging", "multicastmsging"], menuIndex=0),
        )
        self.ops = {
            "oa_source": {"level": self.level},
            "oa_out": SimpleNamespace(par=self.par, sendOSC=self.capture),
        }
        self.dat.op = self.ops.get
        self.monitor = wire.OscMonitor()
        self.values = []

    def capture(self, address, args, *, asBundle, use64BitPrecision):
        self.assertEqual(address, LEVEL)
        self.assertFalse(asBundle)
        self.assertFalse(use64BitPrecision)
        self.assertEqual(len(args), 1)
        self.assertIs(type(args[0]), float)
        packet = wire.encode_osc(address, "f", args)
        self.monitor.accept(packet, self.now)
        event = self.monitor.status(self.now)["events"][0]
        self.assertIsNone(event["timeTag"])
        self.values.append(self.monitor.values[LEVEL][0])

    def test_changes_and_heartbeat_use_wall_time(self):
        for self.now in [0, 0.01, 0.09, 0.1, 0.12, 0.2]:
            self.dat.onFrameStart(1)
        self.assertEqual(self.values, [0.25] * 3)
        for value in [2, 0.75, -1]:
            self.level.value = value
            self.dat.onFrameStart(1)
        self.assertEqual(self.values[-3:], [1, 0.75, 0])

    def test_missing_or_bad_source_releases_once_and_recovers(self):
        self.dat.onFrameStart(1)
        for bad in (float("nan"), float("inf"), "oops", None):
            self.level.value = bad
            self.dat.onFrameStart(2)
        self.level.value = 0.5
        self.dat.onFrameStart(3)
        del self.ops["oa_source"]["level"]
        self.dat.onFrameStart(4)
        del self.ops["oa_source"]
        self.dat.onFrameStart(5)
        self.assertEqual(self.values, [0.25, 0, 0.5, 0])

    def test_never_enables_or_redirects_a_sender(self):
        for param, value in [("active", False), ("shared", True), ("address", "192.0.2.8"), ("port", 9010)]:
            slot = getattr(self.par, param)
            original, slot.value = slot.value, value
            self.dat.onFrameStart(1)
            self.assertEqual(slot.value, value)
            slot.value = original
        self.par.protocol.menuIndex = 1
        self.dat.onFrameStart(1)
        del self.ops["oa_out"]
        self.dat.onFrameStart(1)
        self.assertEqual(self.values, [])

    def test_exit_and_reconnection(self):
        self.dat.onFrameStart(1)
        self.par.active.value = False
        self.dat.onFrameStart(2)
        self.par.active.value = True
        self.dat.onFrameStart(3)
        self.dat.onExit()
        self.dat.onExit()
        self.assertEqual(self.values, [0.25, 0.25, 0])
