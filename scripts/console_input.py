"""Opt-in preview of ArtDmx, sACN or ENTTEC USB Pro DMX input.

Example: python scripts/console_input.py --protocol artnet --interface 192.168.1.20 --source 192.168.1.10
Stop with Ctrl+C. No lighting output, rebroadcast or recording.
See https://art-net.org.uk/downloads/art-net.pdf and
https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf.
"""

import argparse
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import socket
import struct
import threading
import time

ORIGIN = "http://127.0.0.1:5191"
HOST, PORT = "127.0.0.1", 5194
PORTS = {"artnet": 6454, "sacn": 5568}
MAX_RECORDS = 4096
TIMEOUT = 2.5


@dataclass(frozen=True)
class Reading:
    universe: int
    sequence: int
    identity: bytes
    slots: bytes
    terminated: bool = False
    priority: int = 100
    sync: int = 0
    fallback: bool = False
    pap: bool = False


def artdmx(raw: bytes) -> Reading | None:
    """Read only ArtDmx, ignoring ArtPoll, management and other opcodes."""
    if not 20 <= len(raw) <= 530 or raw[:10] != b"Art-Net\0\x00\x50":
        return None
    version, sequence = struct.unpack_from(">HB", raw, 10)
    universe, = struct.unpack_from("<H", raw, 14)
    length, = struct.unpack_from(">H", raw, 16)
    if version < 14 or universe > 32767 or length != len(raw) - 18 or length % 2:
        return None
    return Reading(universe, sequence, raw[13:14], raw[18:])


def sacn(raw: bytes, *, extended=False) -> Reading | None:
    """Single-source callers default to ordinary, unsynchronized level data."""
    if not 126 <= len(raw) <= 638 or raw[:16] != b"\0\x10\0\0ASC-E1.17\0\0\0":
        return None
    if raw[18:22] != b"\0\0\0\x04" or raw[40:44] != b"\0\0\0\x02":
        return None
    for offset in (16, 38, 115):
        field, = struct.unpack_from(">H", raw, offset)
        if field != (0x7000 | (len(raw) - offset)):
            return None
    priority, sync, sequence, options, universe = struct.unpack_from(">BHBBH", raw, 108)
    if (priority > 200 or sync > 63999 or options & 0x80 or not 1 <= universe <= 63999
            or (not extended and (sync or options & 0x20))):
        return None
    count, = struct.unpack_from(">H", raw, 123)
    if raw[117:123] != b"\x02\xa1\0\0\0\x01" or count != len(raw) - 125:
        return None
    pap = raw[125] == 0xdd and extended
    if (raw[125] and not pap) or (pap and (sync or max(raw[126:], default=0) > 200)):
        return None
    return Reading(universe, sequence, raw[22:38], raw[126:], bool(options & 0x40),
                   priority, sync, bool(options & 0x20), pap)


def ipv4(value: str) -> str:
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Specify an IPv4 address") from exc
    if address.is_unspecified or address.is_multicast or address.is_reserved:
        raise argparse.ArgumentTypeError("Specify one unicast IPv4 address")
    return str(address)


class Console:
    def __init__(self, protocol: str, source: str, start: int | None):
        self.protocol = protocol
        self.source = ipv4(source)
        if protocol not in PORTS:
            raise ValueError("Expected artnet or sacn")
        low, high = (0, 32767) if protocol == "artnet" else (1, 63999)
        self.start = low if start is None else start
        if not low <= self.start <= high:
            raise ValueError(f"Start universe must be between {low} and {high}")
        self._lock = threading.Lock()
        self._data: dict[int, tuple[float, Reading]] = {}
        self._expire_at = 0.0

    def receive(self, raw: bytes, sender: str) -> None:
        if sender != self.source:
            return
        art = self.protocol == "artnet"
        packet = artdmx(raw) if art else sacn(raw)
        if packet is None:
            return
        universe = packet.universe - self.start + 1
        if not 1 <= universe <= 32768:
            return
        now = time.monotonic()
        with self._lock:
            if now >= self._expire_at:
                self._expire(now)
                self._expire_at = now + 0.5
            prior = self._data.get(universe)
            if prior and now - prior[0] < TIMEOUT:
                previous = prior[1]
                if previous.identity != packet.identity:
                    return  # One CID or physical port per universe until loss or termination.
                # Art-Net sequence zero disables sequencing. E1.31 includes zero in its wrap.
                if not (art and (not previous.sequence or not packet.sequence)):
                    delta = (previous.sequence - packet.sequence) % (255 if art else 256)
                    if delta < 20 and not packet.terminated:
                        return
            if packet.terminated:
                self._data.pop(universe, None)
            elif prior or len(self._data) < MAX_RECORDS:
                self._data[universe] = now, packet

    def _expire(self, now: float) -> None:
        for u in [u for u, (ts, _) in self._data.items() if now - ts >= TIMEOUT]:
            del self._data[u]

    def snapshot(self) -> bytes:
        # Big endian OAC1, protocol, reserved, first wire universe, record count.
        # The length preserves omitted trailing slots, which are unknown, not live levels.
        with self._lock:
            now = time.monotonic()
            self._expire(now)
            records = list(self._data.items())
        tag = {"artnet": 0, "sacn": 1, "usb": 2}[self.protocol]
        out = bytearray(struct.pack(">4sBBHH", b"OAC1", tag, 0, self.start, len(records)))
        for u, (ts, packet) in records:
            out.extend(struct.pack(">HHH", u, int((now - ts) * 1000), len(packet.slots)))
            out.extend(packet.slots)
        return bytes(out)


def handler(console: Console):
    class Web(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, options=False):
            if (self.client_address[0] != HOST or self.headers.get("Host") != f"{HOST}:{PORT}"
                    or self.headers.get("Origin") != ORIGIN or self.path != "/api/console"
                    or self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0"
                    or (not options and self.headers.get("X-Studio-Input") != "console")):
                self.send_error(403)
                return
            body = b"" if options else console.snapshot()
            self.send_response(204 if options else 200)
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "X-Studio-Input")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if body:
                self.wfile.write(body)

        def do_OPTIONS(self):
            self.reply(options=True)

        def do_POST(self):
            self.reply()

    return Web


@dataclass
class Stream:
    sequence: int
    seen: float
    levels: tuple[float, Reading] | None = None
    pending: tuple[float, Reading] | None = None
    priorities: tuple[float, bytes] | None = None
    # Per-slot publication order. A repeated refresh must not steal LTP.
    changes: list[int] | None = None


@dataclass(frozen=True)
class Policy:
    mode: str
    intensity: frozenset[int]
    pairs: dict[int, int]
    fine: frozenset[int]


@dataclass(frozen=True)
class MergePlan:
    layout: int
    policies: dict[int, Policy]


def parse_merge_plan(raw: bytes) -> MergePlan:
    """Studio exports one-based addresses. Reject overlapping or ambiguous mappings."""
    def unique(items):
        result = dict(items)
        if len(result) != len(items):
            raise ValueError("Duplicate key in console merge plan")
        return result

    def valid(n, lo, hi):
        return type(n) is int and lo <= n <= hi

    if len(raw) > 16 * 1024 * 1024:
        raise ValueError("Use a console merge plan of 16 MiB or less")
    try:
        data = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    except RecursionError as exc:
        raise ValueError("Excessive nesting in console merge plan") from exc
    if (not isinstance(data, dict) or set(data) != {'version', 'kind', 'layout', 'universes'}
            or not valid(data['version'], 1, 1) or data['kind'] != 'console-merge'
            or not valid(data['layout'], 0, 0xffffffff) or not isinstance(data['universes'], list)
            or not 1 <= len(data['universes']) <= MAX_RECORDS):
        raise ValueError("Choose a Studio console merge file for 1–4096 universes")
    policies = {}
    for row in data['universes']:
        if (not isinstance(row, dict) or set(row) != {'universe', 'mode', 'intensity', 'pairs'}
                or not valid(row['universe'], 1, 32768) or row['universe'] in policies
                or row['mode'] not in ('mixed', 'htp', 'ltp')
                or not isinstance(row['pairs'], list) or len(row['pairs']) > 256
                or not isinstance(row['intensity'], list) or len(row['intensity']) > 512):
            raise ValueError("Check universe numbers and modes in the console merge plan")
        used, pairs = set(), {}
        for pair in row['pairs']:
            if (not isinstance(pair, list) or len(pair) != 2 or pair[0] == pair[1]
                    or any(not valid(n, 1, 512) or n in used for n in pair)):
                raise ValueError("Use distinct coarse/fine addresses in 1–512")
            used.update(pair)
            pairs[pair[0]-1] = pair[1]-1
        fine = frozenset(pairs.values())
        levels = set()
        for n in row['intensity']:
            if not valid(n, 1, 512) or n-1 in fine or n-1 in levels:
                raise ValueError("Use distinct intensity addresses without fine slots")
            levels.add(n-1)
        policies[row['universe']] = Policy(row['mode'], frozenset(levels), pairs, fine)
    return MergePlan(data['layout'], policies)


def parameter_merge(policy, bank):
    """Choose one complete source per attribute. Keep the oldest winning timestamp."""
    active = [s for s in bank.values() if s.levels and s.levels[1].slots]
    if not active:
        return b'', None
    if len(active) == 1 and not active[0].priorities:
        ts, packet = active[0].levels
        return packet.slots, ts
    size = max(len(s.levels[1].slots) for s in active)
    slots = bytearray(size)
    best = [-1] * size
    scores = [-1] * size
    winners = [None] * size
    for state in active:
        ts, packet = state.levels
        levels, pap = packet.slots, state.priorities
        stamp = min(ts, pap[0]) if pap else ts
        for i, coarse in enumerate(levels):
            if i in policy.fine:
                continue
            j = policy.pairs.get(i)
            if j is not None and j >= len(levels):
                continue
            priority = packet.priority
            if pap:
                p = pap[1]
                if i >= len(p) or (j is not None and j >= len(p)):
                    continue
                priority = p[i] if j is None else min(p[i], p[j])
                if not priority:
                    continue
            if priority < best[i]:
                continue
            if policy.mode == 'htp' or (policy.mode == 'mixed' and i in policy.intensity):
                score = coarse if j is None else (coarse << 8) + levels[j]
            else:
                score = state.changes[i] if j is None else max(state.changes[i], state.changes[j])
            if priority == best[i] and score <= scores[i]:
                continue
            slots[i] = coarse
            if j is not None:
                slots[j] = levels[j]
            best[i], scores[i], winners[i] = priority, score, stamp
    oldest = min((ts for ts in winners if ts is not None), default=None)
    return (slots, oldest) if oldest is not None else (b'', None)


def sync_packet(data, art):
    if art:
        if (len(data) == 14 and data[:10] == b"Art-Net\0\0R"
                and int.from_bytes(data[10:12], 'big') >= 14):
            return b'', 0, 0
    elif (len(data) == 49 and data[:22] == b"\0\x10\0\0ASC-E1.17\0\0\0\x70\x21\0\0\0\x08"
          and data[38:44] == b"\x70\x0b\0\0\0\x01" and data[47:] == b"\0\0"):
        address = int.from_bytes(data[45:47], 'big')
        if 1 <= address <= 63999:
            return data[22:38], address, data[44]


def stale_sequence(previous, current, art):
    if art and not (previous and current):
        return False
    return (previous - current) % (255 if art else 256) < 20


class MergeConsole(Console):
    """Allowlisted streams, byte HTP by default or a Studio parameter map."""
    def __init__(self, protocol, sources, start=None, *, synchronize=True, merge_plan=None):
        if not 1 <= len(sources) <= 16:
            raise ValueError("Choose 1 to 16 source addresses")
        super().__init__(protocol, sources[0], start)
        self.sources = frozenset(ipv4(s) for s in sources)
        self.synchronize = synchronize
        self.art = protocol == 'artnet'
        self._streams: dict[int, dict[tuple[str, bytes], Stream]] = {}
        self._clocks = {}
        self._clock_timeout = 4.0 if self.art else TIMEOUT
        self._count = 0
        self.plan = merge_plan
        self._publication = 0
        if self.plan and max(self.plan.policies) + self.start - 1 > (32767 if self.art else 63999):
            raise ValueError("Merge plan exceeds the input wire universe range")

    def _publish(self, state, levels):
        if self.plan:
            new = levels[1].slots
            old = state.levels[1].slots if state.levels and levels[0] - state.levels[0] < TIMEOUT else None
            if old != new:
                self._publication += 1
                if not old:
                    state.changes = [self._publication] * len(new)
                else:
                    state.changes = [state.changes[i] if i < len(old) and old[i] == value
                                     else self._publication for i, value in enumerate(new)]
        state.levels, state.pending = levels, None

    def _clock(self, sender, identity, group):
        return sender, b'' if self.art else identity, group

    def _sync(self, now, sender, packet):
        cid, address, seq = packet
        key = self._clock(sender, cid, address)
        prior = self._clocks.get(key)
        if prior is None and len(self._clocks) >= MAX_RECORDS:
            return
        if (not self.art and prior and now - prior[0] < TIMEOUT
                and stale_sequence(prior[1], seq, False)):
            return
        self._clocks[key] = (now, seq)
        for bank in self._streams.values():
            for (peer, identity), state in bank.items():
                if state.pending and self._clock(peer, identity, state.pending[1].sync) == key:
                    self._publish(state, state.pending)

    def receive(self, raw, sender):
        if sender not in self.sources:
            return
        sync = sync_packet(raw, self.art) if self.synchronize else None
        pkt = artdmx(raw) if self.art else sacn(raw, extended=True)
        if pkt and pkt.sync and not self.synchronize and not pkt.terminated:
            return
        if not pkt and not sync:
            return
        with self._lock:
            now = time.monotonic()
            if now >= self._expire_at:
                self._expire(now)
                self._expire_at = now + .5
            if sync:
                self._sync(now, sender, sync)
                return
            u = pkt.universe - self.start + 1
            if not 1 <= u <= 32768 or (self.plan and u not in self.plan.policies):
                return
            identity = (sender, pkt.identity)
            bank = self._streams.get(u, {})
            state = bank.get(identity)
            if state and now - state.seen < TIMEOUT and stale_sequence(state.sequence, pkt.sequence, self.art):
                return
            if pkt.terminated:
                if state:
                    del bank[identity]
                    self._count -= 1
                    if not bank:
                        del self._streams[u]
                return
            if not state:
                if (len(bank) >= (2 if self.art else 16) or self._count >= MAX_RECORDS * 2
                        or (not bank and len(self._streams) >= MAX_RECORDS)):
                    return
                self._count += 1
            if not state or now - state.seen >= TIMEOUT:
                state = self._streams.setdefault(u, {})[identity] = Stream(pkt.sequence, now)
            state.seen, state.sequence = now, pkt.sequence
            if pkt.pap:
                state.priorities = now, pkt.slots
                return
            # Once a second ArtDMX source is merged ArtSync is ignored.
            if self.art and len(bank) > 1:
                for other in bank.values():
                    if other.pending:
                        self._publish(other, other.pending)
            elif self.synchronize and (self.art or pkt.sync):
                clock = self._clocks.get(self._clock(sender, pkt.identity, pkt.sync))
                if clock and (now - clock[0] < self._clock_timeout or (not self.art and not pkt.fallback)):
                    state.pending = now, pkt
                    return
            self._publish(state, (now, pkt))

    def _expire(self, now):
        active = set()
        for u, bank in list(self._streams.items()):
            for ident, state in list(bank.items()):
                if now - state.seen >= TIMEOUT:
                    del bank[ident]
                    self._count -= 1
                    continue
                if state.priorities and now - state.priorities[0] >= TIMEOUT:
                    state.priorities = None
                if state.pending:
                    _, packet = state.pending
                    clock = self._clocks.get(self._clock(*ident, packet.sync))
                    if (self.art or packet.fallback) and (not clock or now - clock[0] >= self._clock_timeout):
                        self._publish(state, state.pending)
                for attr in ('levels','pending'):
                    value = getattr(state, attr)
                    if value and now - value[0] >= TIMEOUT:
                        setattr(state, attr, None)
                    elif value:
                        active.add(self._clock(*ident, value[1].sync))
            if not bank:
                del self._streams[u]
        for key, clock in list(self._clocks.items()):
            if now - clock[0] >= self._clock_timeout and key not in active:
                del self._clocks[key]

    def snapshot(self):
        with self._lock:
            now = time.monotonic()
            self._expire(now)
            magic = b"OAC2" if self.plan else b"OAC1"
            out = bytearray(struct.pack(">4sBBHH", magic, int(not self.art), 0, self.start, 0))
            if self.plan:
                out.extend(struct.pack(">I", self.plan.layout))
            n = 0
            for u, bank in self._streams.items():
                if self.plan:
                    slots, oldest = parameter_merge(self.plan.policies[u], bank)
                    if slots:
                        out.extend(struct.pack(">HHH", u, int((now-oldest)*1000), len(slots)))
                        out.extend(slots)
                        n += 1
                    continue
                slots = bytearray()
                best = [-1] * 512
                # The browser has one TTL per universe. A fresh standby must
                # never extend a primary's winning slots or stale priorities.
                winners = [now] * 512
                oldest = None
                for state in bank.values():
                    if not state.levels:
                        continue
                    ts, packet = state.levels
                    levels, pap = packet.slots, state.priorities
                    if len(levels) > len(slots):
                        slots.extend(bytes(len(levels) - len(slots)))
                    if not pap and len(bank) == 1:
                        slots[:] = levels
                        oldest = ts
                        break
                    stamp = min(ts, pap[0]) if pap else ts
                    for i, level in enumerate(levels):
                        if pap and (i >= len(pap[1]) or not pap[1][i]):
                            continue
                        priority = pap[1][i] if pap else packet.priority
                        if priority > best[i] or (priority == best[i] and level > slots[i]):
                            slots[i], best[i] = level, priority
                            winners[i] = stamp
                if slots:
                    if oldest is None:
                        oldest = min(winners)
                    out.extend(struct.pack(">HHH", u, int((now-oldest)*1000), len(slots)))
                    out.extend(slots)
                    n += 1
            struct.pack_into(">H", out, 8, n)
            return bytes(out)


class UsbConsole(Console):
    """Receive label 5 only. Widget errors, alternate codes and partial messages never refresh levels."""
    def __init__(self, universe):
        super().__init__('sacn', HOST, 1)
        if not 1 <= universe <= 32768:
            raise ValueError("Choose a Studio USB universe from 1 to 32768")
        self.protocol = 'usb'
        self.universe = universe
        self.buf = bytearray()

    def feed(self, data):
        self.buf.extend(data)
        while self.buf:
            pos = self.buf.find(b'\x7e')
            if pos == -1:
                self.buf.clear()
                return
            del self.buf[:pos]
            if len(self.buf) < 4:
                return
            length, = struct.unpack_from('<H', self.buf, 2)
            if length > 600:
                del self.buf[:1]
                continue
            if len(self.buf) < 5 + length:
                return
            if self.buf[4 + length] != 0xe7:
                del self.buf[:1]
                continue
            if self.buf[1] == 5 and 3 <= length <= 514 and self.buf[4:6] == b'\0\0':
                with self._lock:
                    self._data[self.universe] = time.monotonic(), Reading(
                        self.universe, 0, b'usb', bytes(self.buf[6:4 + length]))
            del self.buf[:5 + length]


def join_groups(sock, interface, ranges):
    groups = set()
    for text in ranges:
        first, sep, last = text.partition('-')
        if not first.isdecimal() or (sep and not last.isdecimal()):
            raise ValueError("Use --join U or --join FIRST-LAST")
        lo, hi = int(first), int(last) if sep else int(first)
        if not 1 <= lo <= hi <= 63999 or hi - lo >= 512:
            raise ValueError("Choose up to 512 sACN groups in 1–63999")
        groups.update(range(lo, hi+1))
    if len(groups) > 512:
        raise ValueError("At most 512 joined groups")
    for u in sorted(groups):
        group = bytes([239, 255, u >> 8, u & 255])
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, group + socket.inet_aton(interface))


def main() -> None:
    import contextlib
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--protocol", required=True, choices=[*PORTS, 'usb'])
    parser.add_argument("--interface", type=ipv4, help="Local IPv4 address to receive on")
    parser.add_argument("--source", type=ipv4, action='append', help="Allowed desk IPv4, repeat for merge")
    parser.add_argument("--start-universe", type=int, help="Wire universe mapped to Studio universe 1")
    parser.add_argument("--merge", action="store_true", help="Merge explicitly allowed streams by priority and HTP")
    parser.add_argument("--merge-plan", help="Studio parameter merge JSON for --merge (network preview only)")
    parser.add_argument("--sync", action="store_true", help="Process sync frames in the merge receiver")
    parser.add_argument("--join", action="append", default=[], help="Join sACN groups (1-16 or 100), repeat for sync group")
    parser.add_argument("--usb-port", help="Dedicated ENTTEC DMX USB Pro port for input")
    parser.add_argument("--usb-universe", type=int, help="Destination Studio universe for USB, default 1")
    args = parser.parse_args()
    if args.merge_plan is not None and not args.merge:
        parser.error("--merge-plan requires --merge")
    usb = args.protocol == 'usb'
    if usb:
        if not args.usb_port or args.source or args.interface or args.sync or args.merge or args.join or args.start_universe is not None:
            parser.error("USB requires --usb-port and accepts only --usb-universe")
    elif args.usb_port or args.usb_universe is not None or not args.source or not args.interface:
        parser.error("Network input needs --interface and --source, without USB options")
    elif args.join and args.protocol != 'sacn':
        parser.error("Only sACN can join multicast groups")
    elif len(args.source) > 1 and not args.merge:
        parser.error("Multiple desks require --merge")
    with contextlib.ExitStack() as stack:
        try:
            if usb:
                import serial
                console = UsbConsole(1 if args.usb_universe is None else args.usb_universe)
                port = stack.enter_context(serial.Serial(args.usb_port, baudrate=57600, timeout=.05,
                                                         write_timeout=.25, exclusive=True))
                if port.write(b'\x7e\x08\x01\x00\x00\xe7') != 6:
                    raise OSError("Could not select USB receive mode")
                print(f"DMX USB Pro preview on {args.usb_port} to U{console.universe}.", flush=True)
            else:
                if args.merge or args.sync:
                    plan = None
                    if args.merge_plan is not None:
                        with open(args.merge_plan, 'rb') as f:
                            plan = parse_merge_plan(f.read(16 * 1024 * 1024 + 1))
                    console = MergeConsole(args.protocol, args.source, args.start_universe,
                                           synchronize=args.sync, merge_plan=plan)
                    if plan:
                        print(f"Parameter merge on {len(plan.policies)} universes, patch {plan.layout:08x}.", flush=True)
                else:
                    console = Console(args.protocol, args.source[0], args.start_universe)
                udp = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
                if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                    udp.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                udp.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2 * 1024 * 1024)
                # Wildcard bind lets the OS deliver packets addressed to the
                # multicast group or subnet broadcast, still filtered by source.
                wildcard = args.join or (args.sync and args.protocol == 'artnet')
                udp.bind(('', PORTS[args.protocol]) if wildcard else (args.interface, PORTS[args.protocol]))
                join_groups(udp, args.interface, args.join)
                udp.settimeout(.5)
                print(f"Preview only. {args.protocol} from {args.source}. Wire {console.start} maps to Studio U1.", flush=True)
        except (ValueError, ImportError, OSError) as exc:
            parser.error(str(exc))
        with ThreadingHTTPServer((HOST, PORT), handler(console)) as web:
            threading.Thread(target=web.serve_forever, daemon=True).start()
            try:
                while True:
                    if usb:
                        console.feed(port.read(max(1, min(port.in_waiting, 8192))))
                    else:
                        try:
                            raw, (peer, _) = udp.recvfrom(65535)
                        except socket.timeout:
                            continue
                        console.receive(raw, peer)
            except KeyboardInterrupt:
                pass
            finally:
                web.shutdown()


if __name__ == "__main__":
    main()
