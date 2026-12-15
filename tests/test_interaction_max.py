"""Static Max graph checks plus the actual OSC wire codec, without networking or DSP."""
import json
import unittest

from scripts.interaction_max import DEST, LEVEL, contents
from scripts.show_protocols import decode_osc, encode_osc, METHODS


class MaxCompanion(unittest.TestCase):
    def setUp(self):
        self.patch = json.loads(DEST.read_text(encoding="utf8"))["patcher"]
        self.nodes = {b["box"]["id"]: b["box"] for b in self.patch["boxes"]}
        self.edges = [(tuple(row["patchline"]["source"]), tuple(row["patchline"]["destination"]))
                      for row in self.patch["lines"]]

    def connected(self, first, last, outlet=0, inlet=0):
        self.assertIn(((first, outlet), (last, inlet)), self.edges)

    def test_distribution_and_object_ports(self):
        self.assertEqual(DEST.read_text(encoding="utf8"), contents())
        self.assertEqual(len(self.nodes), len(self.patch["boxes"]))
        self.assertEqual(len(self.edges), len(set(self.edges)))
        for (a, i), (b, j) in self.edges:
            self.assertIn(i, range(self.nodes[a]["numoutlets"]))
            self.assertIn(j, range(self.nodes[b]["numinlets"]))
        self.assertEqual(self.patch["openinpresentation"], 1)
        for obj in self.nodes.values():
            if "presentation_rect" in obj:
                x, y, w, h = obj["presentation_rect"]
                self.assertLessEqual(x + w, self.patch["rect"][2])
                self.assertLessEqual(y + h, self.patch["rect"][3])

    def test_note_ownership_and_lost_release(self):
        self.assertEqual(self.nodes["keys"]["mode"], 2)
        self.connected("notes", "midi-id", 2, 1)
        self.connected("keys", "touch-event", 1, 1)
        self.connected("notes", "midi-event", 1, 1)
        self.connected("midi-event", "midi-gate", 0, 1)
        self.connected("event", "priority")
        self.connected("store", "priority", 0, 1)
        self.connected("owner", "priority", 2, 2)
        self.assertEqual(self.nodes["priority"]["text"], "if $i2 > 0 || $i1 == $i3 then $i1")
        self.connected("key-state", "timeout", 1)
        self.connected("stop", "timeout", 1)
        self.connected("timeout", "reset")
        self.connected("release", "reset")
        self.connected("reset", "bounded")
        self.assertEqual(self.nodes["timeout"]["text"], "delay 8000")

    def test_closed_outputs_and_heartbeat(self):
        self.assertEqual(self.nodes["init"]["text"], "loadmess 0")
        for dest in ["volume", "osc", "midi"]:
            self.connected("init", dest)
        self.assertEqual(self.nodes["gain"]["text"], "line~ 0.")
        self.connected("gain", "master", 0, 1)
        self.connected("master", "speakers", 0, 0)
        self.connected("master", "speakers", 0, 1)
        self.assertEqual(self.nodes["clock"]["text"], "metro 100")
        self.connected("clock", "held")
        self.connected("route", "held", 2, 1)
        self.connected("route", "down", 1)
        self.connected("held", "gate", 0, 1)
        self.connected("open", "off", 1)
        self.connected("off", "zero")
        self.connected("zero", "gate", 0, 1)
        self.connected("open", "gate")
        self.assertEqual(self.nodes["gate"]["text"], "gate 1 0")
        self.assertEqual([(a, b) for (a, _), (b, _) in self.edges if b in ("local", "address")],
                         [("gate", "address"), ("address", "local")])

    def test_wire_contract(self):
        self.assertEqual(self.nodes["address"]["text"], "prepend " + LEVEL)
        self.assertEqual(self.nodes["local"]["text"], "udpsend 127.0.0.1 9000")
        self.assertEqual(self.nodes["normalized"]["text"], "/ 127.")
        self.assertEqual(METHODS[LEVEL][0], "f")
        for velocity in range(128):
            value = velocity / 127
            event, = decode_osc(encode_osc(LEVEL, "f", [value]))
            self.assertEqual((event["path"], event["tags"]), (LEVEL, "f"))
            self.assertAlmostEqual(event["args"][0], value, places=6)
