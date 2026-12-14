"""Run Studio's actual bridge and input parsers entirely in memory on an OAD capture."""
from pathlib import Path
import argparse
import json
import struct
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge
from scripts import console_input as inbox


class Clock:
    def __init__(self):
        self.now = 1.0

    def monotonic(self):
        return self.now

    def sleep(self, value):
        self.now += value


def frames(stream):
    while header := stream.read(4):
        if len(header) != 4:
            raise ValueError("Incomplete frame size")
        size, = struct.unpack(">I", header)
        if not 522 <= size <= 4 * 1024 * 1024:
            raise ValueError("Invalid frame size")
        data = stream.read(size)
        if len(data) != size:
            raise ValueError("Incomplete packet")
        yield data


class Sink:
    def __init__(self, protocol):
        self.art = protocol == "artnet"
        self.parse = inbox.artdmx if self.art else inbox.sacn
        self.expected = {}
        self.received = {}
        self.last = {}
        self.datagrams = self.terminations = 0
        self.examples = []
        self.receiver = inbox.Console(protocol, "127.0.0.1", None)
        self.blackout = False

    def sendto(self, raw, address):
        packet = self.parse(raw)
        if not packet or len(packet.slots) != 512:
            raise ValueError("Packet rejected by input parser")
        u = packet.universe + int(self.art)
        if u not in self.expected or packet.slots != self.expected[u]:
            raise ValueError(f"Address or slot mismatch on U{u}")
        previous = self.last.get(u)
        next_seq = (previous % 255 + 1 if self.art else (previous + 1) % 256) if previous is not None else int(self.art)
        if packet.sequence != next_seq:
            raise ValueError(f"Bad sequence for U{u}")
        self.last[u] = packet.sequence
        self.datagrams += 1
        self.terminations += int(packet.terminated)
        n = self.received.get(u, 0)
        if packet.terminated != (self.blackout and not self.art and n >= 3):
            raise ValueError("Unexpected stream termination flag")
        self.received[u] = n + 1
        if len(self.examples) < 6 and u == min(self.expected) and not self.blackout:
            self.examples.append(raw)
        self.receiver.receive(raw, "127.0.0.1")

    def expect(self, values, blackout=False):
        self.expected, self.received, self.blackout = values, {}, blackout

    def verify(self):
        n = (3 if self.art else 6) if self.blackout else 1
        if self.received.keys() != self.expected.keys() or any(v != n for v in self.received.values()):
            raise ValueError("Missing or duplicated packets")
        if self.blackout and not self.art:
            if self.receiver._data:
                raise ValueError("sACN stream still present")
        elif (self.receiver._data.keys() != self.expected.keys() or
              any(self.receiver._data[u][1].slots != data for u, data in self.expected.items())):
            raise ValueError("Decoded console levels diverged")

    def faults(self, clock):
        # Use actual captured packets for a burst loss and a delayed duplicate.
        if len(self.examples) < 6:
            return "Too few frames"
        receiver = inbox.Console(self.receiver.protocol, "127.0.0.1", None)
        first, old, _, _, _, newest = self.examples
        u = self.parse(first).universe + int(self.art)
        for p in (first, old):
            receiver.receive(p, "127.0.0.1")
        clock.sleep(0.075)
        if receiver._data[u][1] != self.parse(old):
            raise ValueError("Lost the previous look during a 75 ms gap")
        for p in (newest, old, old, newest[:16]):
            receiver.receive(p, "127.0.0.1")
        if receiver._data[u][1] != self.parse(newest):
            raise ValueError("Late or incomplete packet replaced fresh levels")
        clock.sleep(inbox.TIMEOUT + 0.1)
        if len(receiver.snapshot()) != 10:
            raise ValueError("Stale universe did not expire")
        return "Hold, recover, reject delayed duplicate and truncated input, expire"


def verify(stream):
    clock = Clock()
    art, sacn = Sink("artnet"), Sink("sacn")
    sinks = (art, sacn)
    # No destination is supplied on either constructor, so no sockets exist.
    a, b = bridge.ArtNetBridge(), bridge.SacnBridge()
    a.ip, a._sock = "memory", art
    b.ip, b._sock = "memory", sacn
    bus = bridge.StudioDmx(a, b)
    route = bridge.STUDIO_ROUTE
    count = 0
    with patch.object(bridge, "time", clock), patch.object(inbox, "time", clock):
        token = bus.request(route + "/open", "open", b"")["token"]
        for data in frames(stream):
            # Decode the source slots separately from the bridge's OAD parser.
            size, = struct.unpack_from(">H", data, 4)
            levels = dict(struct.iter_unpack(">H512s", data[8:8 + 514 * size]))
            for sink in sinks:
                sink.expect(levels)
            clock.sleep(0.025)
            bus.request(route, token, data)
            for sink in sinks:
                sink.verify()
            count += 1
            if count == 1 or count % 1000 == 0:
                # Simulate an unresponsive desk in mid-show. Check each
                # shutdown packet and force a new session before resuming.
                _, dark = bridge.read_dmx_frame(data, bus.max_universe)
                for sink in sinks:
                    sink.expect(dark, True)
                clock.sleep(bridge.STUDIO_TIMEOUT + 0.05)
                bus.expire()
                for sink in sinks:
                    sink.verify()
                try:
                    bus.request(route, token, data)
                except PermissionError:
                    pass
                else:
                    raise ValueError("Expired session unexpectedly resumed")
                token = bus.request(route + "/open", "open", b"")["token"]
        if not count:
            raise ValueError("No timeline frames")
        if bus._dark:
            for sink in sinks:
                sink.expect(bridge.read_dmx_frame(data, bus.max_universe)[1], True)
            bus.request(route + "/stop", token, b"")
            for sink in sinks:
                sink.verify()
        return dict(frames=count, universes=size, timeouts=1 + count // 1000,
                    artNetPackets=art.datagrams, sacnPackets=sacn.datagrams,
                    sacnTerminations=sacn.terminations, artNetFaults=art.faults(clock),
                    sacnFaults=sacn.faults(clock), transport="memory only, simulated clock")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with args.capture.open("rb") as stream:
        result = json.dumps(verify(stream), indent=2)
    if args.output:
        with args.output.open("x", encoding="utf-8") as report:
            report.write(result + "\n")
    print(result)
