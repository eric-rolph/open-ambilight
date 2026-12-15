"""Protocol v2 transport tests. Only the unicast test opens IPv4 loopback sockets."""
from contextlib import closing
from copy import deepcopy
import io
import json
import socket
import struct
import unittest
from unittest.mock import patch

import bridge
from scripts import console_input


API = bridge.STUDIO_ROUTE
ART = dict(protocol="artnet", ip="192.0.2.10", first=1, last=3, start=0)
SACN = dict(protocol="sacn", ip="multicast", first=1, last=3, start=255)
OPTIONS = dict(sourceIp="192.0.2.1", artSyncPrefix=24, sacnPriority=120, sacnSync=63999)
SYNC = b"Art-Net\0\x00\x52\x00\x0e\x00\x00"
GROUP = ("239.255.249.255", 5568)
DISCOVERY = ("239.255.250.214", 5568)


def v2(*routes, **options):
    return dict(version=2, routes=[dict(r) for r in (routes or (ART, SACN))],
                transport={**OPTIONS, **options})


def frame(*ids, level=70):
    return (struct.pack(">4sHH", b"OAD2", len(ids), 0)
            + b"".join(struct.pack(">HB", i, i % 256) + bytes([level]) * 511 for i in ids)
            + (b"\x01" + bytes(63)) * len(ids))


def lease(routes):
    desk = bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)
    result = desk.request(API + "/open", "open", b"")
    return desk, result


class Cable:
    """Record actual wire order across all senders. Fail on any unexpected broadcast."""
    def __init__(self, wire):
        self.wire = wire
        self.bindings = []
        self.options = {}
        self.close_count = 0
        self.fault = lambda _data, _dest: False

    def bind(self, address):
        self.bindings.append(address)

    def setsockopt(self, level, key, value):
        self.options[level, key] = value

    def setblocking(self, flag):
        self.blocking = flag

    def sendto(self, data, destination):
        if self.blocking or self.close_count:
            raise AssertionError("Closed or blocking socket")
        if bool(self.options.get((socket.SOL_SOCKET, socket.SO_BROADCAST))) != (data == SYNC):
            raise AssertionError("Broadcast must be enabled only for ArtSync")
        if self.fault(data, destination):
            raise BlockingIOError("queue full")
        self.wire.append((data, destination))
        return len(data)

    def close(self):
        self.close_count += 1


class TestTransport(unittest.TestCase):
    def setUp(self):
        self.clock = 1.
        self.wire = []
        self.ports = []
        self.enterContext(patch.object(bridge.socket, "socket", self.new_socket))
        self.enterContext(patch.object(bridge.time, "monotonic", lambda: self.clock))
        self.enterContext(patch.object(bridge.time, "sleep", self.advance))

    def new_socket(self, family, kind):
        self.assertEqual((family, kind), (socket.AF_INET, socket.SOCK_DGRAM))
        self.ports.append(Cable(self.wire))
        return self.ports[-1]

    def advance(self, seconds):
        self.clock += seconds

    def session(self, plan):
        with patch("builtins.open", return_value=io.BytesIO(json.dumps(plan).encode())):
            routes = bridge.StudioRoutes.from_file("reviewed.json")
        self.addCleanup(routes.close)
        desk, result = lease(routes)
        self.assertEqual(result["routePlan"], plan)
        self.assertEqual(result["version"], 2)
        self.assertFalse(self.wire, "No network activity on startup or handshake")
        return desk, result["token"]

    def test_strict_contract_before_opening_any_socket(self):
        invalid = [
            {"version": 2, "routes": [ART]}, dict(v2(), version=1), dict(v2(), version=2.0),
            dict(v2(), transport=None), dict(v2(), transport={"sourceIp": OPTIONS["sourceIp"]}),
            v2(foo=True), v2(ART), v2(SACN), v2(dict(ART, ip="multicast"), SACN),
            v2(dict(ART, ip="192.0.3.1"), SACN),
            v2(ART, dict(SACN, ip="239.255.0.1")),
            v2(ART, SACN, dict(SACN, ip=ART["ip"], start=257)),
            v2(ART, dict(SACN, ip=ART["ip"], start=257), SACN),
            v2(ART, SACN, dict(SACN, first=4, last=5, start=257)),
            v2(ART, SACN, dict(SACN, start=258)),
            v2(sourceIp="192.0.2.63", artSyncPrefix=26),
            v2(sourceIp="192.0.2.64", artSyncPrefix=26),
            v2(dict(ART, ip="192.0.2.63"), SACN, artSyncPrefix=26),
            v2(dict(ART, ip="192.0.2.64"), SACN, artSyncPrefix=26),
            *[v2(artSyncPrefix=x) for x in (-1, 7, 31, 32, 23.0, False, "24")],
            *[v2(sacnPriority=x) for x in (-1, 201, 200.0, None, True, "100")],
            *[v2(sacnSync=x) for x in (-1, 255, 256, 257, 64000, True, "1", 1.0)],
            *[v2(sourceIp=x) for x in (None, 1, "192.0.2.255", "192.0.2.0", "239.1.1.1", "::1")],
        ]
        for plan in invalid:
            with self.subTest(plan=plan), self.assertRaises(ValueError):
                bridge.StudioRoutes(plan)
        with self.assertRaisesRegex(ValueError, "--dmx-source-ip"):
            bridge.StudioRoutes(v2(), "192.0.2.2")
        with patch("builtins.open", return_value=io.BytesIO(
            json.dumps(v2()).replace('"sacnSync":', '"sacnSync": 0, "sacnSync":').encode()
        )), self.assertRaisesRegex(ValueError, "Duplicate"):
            bridge.StudioRoutes.from_file("bad.json")
        self.assertFalse(self.ports)

    def test_101_universes_mirrored_and_synchronized(self):
        plan = v2(dict(ART, last=101), dict(ART, last=101, ip="192.0.2.11"),
                  dict(SACN, last=101, start=1))
        desk, token = self.session(plan)
        art, sacn = self.ports
        self.assertEqual(art.bindings, [("192.0.2.1", 6454)])
        self.assertEqual(sacn.bindings, [("192.0.2.1", 0)])
        self.assertEqual(sacn.options[socket.IPPROTO_IP, socket.IP_MULTICAST_IF], b"\xc0\0\x02\x01")
        self.assertEqual(sacn.options[socket.IPPROTO_IP, socket.IP_MULTICAST_TTL], 1)
        original = deepcopy(plan)
        plan["transport"]["sourceIp"] = "192.0.2.7"
        plan["routes"][0]["ip"] = "192.0.2.20"
        self.assertEqual(desk.routes.plan, original)
        for seq in range(2):
            self.wire.clear()
            result = desk.request(API, token, frame(*range(1, 102), level=seq))
            self.assertEqual(result, {"ok": True, "universes": 101})
            self.assertEqual(len(self.wire), 305 + (seq == 0))
            for index in range(101):
                a, mirror, s = self.wire[index*3:index*3+3]
                self.assertEqual(a[0], mirror[0])
                self.assertEqual(a[1], ("192.0.2.10", 6454))
                self.assertEqual(mirror[1], ("192.0.2.11", 6454))
                self.assertEqual(a[0][:18], b"Art-Net\0\0P\0\x0e" + bytes([seq+1, 0, index, 0, 2, 0]))
                packet, dest = s
                self.assertEqual(dest, (f"239.255.0.{index+1}", 5568))
                self.assertEqual(packet[108:115], bytes([120, 249, 255, seq, 32, 0, index+1]))
                self.assertEqual(packet[126:], bytes([index+1]) + bytes([seq]) * 511)
                self.assertEqual(a[0][18:], packet[126:])
            self.assertEqual(self.wire[303], (SYNC, ("192.0.2.255", 6454)))
            cid = self.wire[2][0][22:38]
            self.assertEqual(self.wire[304],
                (bytes.fromhex("001000004153432d45312e3137000000702100000008") + cid
                 + bytes.fromhex("700b00000001") + bytes([seq, 249, 255, 0, 0]), GROUP))
            if seq == 0:
                self.assertEqual(self.wire[305][1], DISCOVERY)
        desk.routes.close()
        self.assertEqual((art.close_count, sacn.close_count), (1, 1))

    def test_multicast_discovery_sorted_sparse_paged_active_and_withdrawn(self):
        desk, token = self.session(v2(dict(SACN, last=256, start=512),
                                      dict(SACN, first=257, last=513),
                                      dict(SACN, first=514, last=600, start=900),
                                      artSyncPrefix=0))
        body = frame(*range(1, 514))
        for i in range(41):
            self.wire.clear()
            # Keep the lease current, advance two full discovery windows.
            if i:
                self.advance(.5)
            desk.request(API, token, body)
            pages = [raw for raw, destination in self.wire if destination == DISCOVERY]
            if i not in (0, 20, 40):
                self.assertEqual(pages, [])
                continue
            self.assertEqual([len(page) for page in pages], [1144, 124])
            for n, packet in enumerate(pages):
                self.assertEqual(packet[22:38], self.wire[0][0][22:38])
                self.assertEqual(packet[18:22], b"\0\0\0\x08")
                self.assertEqual(packet[40:44], b"\0\0\0\x02")
                self.assertEqual(packet[44:108], self.wire[0][0][44:108])
                self.assertEqual(packet[108:112], bytes(4))
                self.assertEqual(packet[114:120], bytes([0, 0, 0, 1, n, 1]))
                for base in (16, 38, 112):
                    self.assertEqual(int.from_bytes(packet[base:base+2], "big"), 0x7000 | (len(packet)-base))
            self.assertEqual(struct.unpack(">514H", pages[0][120:] + pages[1][120:]),
                             (*range(255, 768), 63999))
        self.wire.clear()
        desk.request(API + "/stop", token, b"")
        withdrawn = [raw for raw, addr in self.wire if addr == DISCOVERY]
        self.assertEqual(len(withdrawn), 1)
        self.assertEqual(withdrawn[0][112:], bytes.fromhex("7008000000010000"))

    def test_sync_then_hold_blackout_and_terminate_with_actual_preview_decoders(self):
        for mode in ("stop", "expire", "shutdown"):
            self.wire.clear()
            desk, token = self.session(v2())
            art = console_input.MergeConsole("artnet", ["192.0.2.1"], start=0)
            sacn = console_input.MergeConsole("sacn", ["192.0.2.1"], start=255)

            def read(receiver):
                return [receiver.snapshot()[16+i*518:16+(i*518)+512] for i in range(3)]

            def replay(packets):
                for packet, (_, port) in packets:
                    (art if port == 6454 else sacn).receive(packet, "192.0.2.1")

            def levels(value):
                return [bytes([i]) + bytes([value])*511 for i in (1,2,3)]

            desk.request(API, token, frame(1, 2, 3))
            replay(self.wire)
            self.wire.clear()
            desk.request(API, token, frame(1, 2, 3, level=255))
            replay(self.wire[:6])
            for receiver in (art, sacn):
                self.assertEqual(read(receiver), levels(70))
            replay(self.wire[6:])
            for receiver in (art, sacn):
                self.assertEqual(read(receiver), levels(255))
            self.wire.clear()
            if mode == "stop":
                desk.request(API + "/stop", token, b"")
            else:
                desk._last_input -= 3
                desk.expire(closing=mode == "shutdown")
            self.assertEqual([raw for raw, _ in self.wire if raw == SYNC], [SYNC]*3)
            self.assertFalse(any(addr == GROUP for raw, addr in self.wire))
            self.assertEqual([raw[109:111] + raw[112:113] for raw, _ in self.wire if len(raw) == 638],
                             [bytes(3)] * 9 + [b"\0\0\x40"] * 9)
            replay(self.wire[:21])
            for receiver in (art, sacn):
                self.assertEqual(read(receiver), levels(0))
            replay(self.wire[21:])
            self.assertEqual(len(sacn.snapshot()), 10)

    def test_unicast_sync_and_priority_edges_without_multicast_side_effects(self):
        for priority in (0, 200):
            for sync in (0, 123):
                self.wire.clear()
                plan = v2(dict(SACN, ip=ART["ip"]), artSyncPrefix=0, sacnPriority=priority, sacnSync=sync)
                desk, token = self.session(plan)
                for i in range(258):
                    self.wire.clear()
                    desk.request(API, token, frame(2))
                    self.assertEqual([addr for _, addr in self.wire], [(ART["ip"], 5568)] * (2 if sync else 1))
                    data = self.wire[0][0]
                    self.assertEqual(data[108:115], bytes([priority, 0, sync, i%256, 32 if sync else 0, 1, 0]))
                    if sync:
                        self.assertEqual(self.wire[1][0][44], i%256)
                        self.assertEqual(self.wire[1][0][22:38], data[22:38])

    def test_non_octet_subnet_and_no_sync_when_patch_does_not_use_this_route(self):
        desk, token = self.session(v2(dict(ART, ip="192.0.2.70"), SACN,
                                      sourceIp="192.0.2.90", artSyncPrefix=26))
        desk.request(API, token, frame(1))
        self.assertEqual(self.wire[2], (SYNC, ("192.0.2.127", 6454)))
        self.wire.clear()
        desk, token = self.session(v2(dict(ART, first=3), SACN))
        desk.request(API, token, frame(1))
        self.assertTrue(all(port == 5568 for _, (_, port) in self.wire))

    def test_link_error_revokes_lease_and_no_partial_live_sync(self):
        for kind in ("data", "pulse", "universe", "short", "sync", "discovery"):
            self.wire.clear()
            desk, token = self.session(v2())
            art, acn = self.ports[-2:]
            if kind == "data":
                art.fault = lambda packet, _: packet[-1] == 70 and packet[14] == 1
            if kind == "pulse":
                art.fault = lambda packet, _: packet == SYNC
            if kind == "universe":
                acn.fault = lambda packet, _: packet[-1] == 70
            if kind == "short":
                write = art.sendto
                art.sendto = lambda p, d: 1 if p[-1] == 70 else write(p, d)
            if kind == "sync":
                acn.fault = lambda _, dest: dest == GROUP
            if kind == "discovery":
                acn.fault = lambda _, dest: dest == DISCOVERY
            with self.subTest(kind=kind), self.assertRaises(OSError):
                desk.request(API, token, frame(1, 2, 3))
            with self.assertRaises(PermissionError):
                desk.request(API, token, frame(1))
            self.assertEqual(sum(len(p) == 638 and p[112] == 64 for p, _ in self.wire), 9)
            self.assertEqual(sum(len(p) == 638 and p[112] == 0 and p[-1] == 0 for p, _ in self.wire), 9)
            if kind in ("data", "universe", "short"):
                self.assertEqual(sum(p == SYNC for p, _ in self.wire), 3)  # dark frames only
                self.assertFalse(any(dest == GROUP for p, dest in self.wire))


class TestLocalTransport(unittest.TestCase):
    def test_real_ipv4_loopback_unicast_with_sync(self):
        # Only a temporary 127.0.0.1 destination. No multicast memberships or interface broadcasts.
        with closing(socket.socket(socket.AF_INET, socket.SOCK_DGRAM)) as receiver:
            receiver.bind(("127.0.0.1", 0))
            receiver.settimeout(1.0)
            host, port = receiver.getsockname()
            plan = v2(dict(SACN, ip=host), sourceIp=host, artSyncPrefix=0)
            with closing(bridge.StudioRoutes(plan)) as routes:
                sender = routes.senders["sacn", host]
                sender.port = port
                desk, result = lease(routes)
                token = result["token"]
                desk.request(API, token, frame(1, 3))
                for length in (638, 638, 49):
                    raw, address = receiver.recvfrom(1200)
                    self.assertEqual((len(raw), address[0]), (length, host))
                    if length == 638:
                        self.assertEqual(console_input.sacn(raw, extended=True).sync, 63999)
                    else:
                        self.assertEqual(console_input.sync_packet(raw, False), (sender._cid, 63999, 0))
                desk.request(API + "/stop", token, b"")
                for expected in [0] * 6 + [64] * 6:
                    packet = receiver.recv(1200)
                    self.assertEqual((packet[112], packet[109:111]), (expected, bytes(2)))


if __name__ == "__main__":
    unittest.main()
