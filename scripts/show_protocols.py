"""Strict OSC datagrams and PosiStageNet v2 frames for the local preview monitor."""

import base64
from collections import deque
import math
import re
import struct

OSC_LIMIT = 16384
PSN_LIMIT = 8192
MAX_TRACKERS = 512
PSN_INFO, PSN_DATA = 0x6756, 0x6755
PSN_GROUP = "236.10.10.10"
SERIAL = {"h": (">q", -(2**63), 2**63 - 1), "t": (">Q", 0, 2**64 - 1)}
CONSTANTS = {"T": True, "F": False, "N": None, "I": None}
VECTOR = {0: "position", 1: "speed", 2: "orientation", 4: "acceleration", 5: "target"}


def require(valid, error):
    if not valid:
        raise ValueError(error)


def integer(n, lo, hi):
    require(type(n) is int and lo <= n <= hi, f"Expected an integer between {lo} and {hi}")
    return n


def number(n, size=32):
    limit = 3.4028234663852886e38 if size == 32 else 1.7976931348623157e308
    require(type(n) in (int, float) and -limit <= n <= limit, "Expected a finite number")
    return n


def _pad(raw):
    return raw + b"\0" * (-len(raw) % 4)


def _text(value, size=2048):
    require(isinstance(value, str) and "\0" not in value, "Invalid OSC string")
    raw = value.encode("utf-8")
    require(len(raw) <= size, "OSC string too long")
    return _pad(raw + b"\0")


def _path(value, outbound=False):
    require(
        isinstance(value, str)
        and value.startswith("/")
        and 1 < len(value) <= 512
        and all(32 < ord(c) < 127 for c in value)
        and "//" not in value
        and "#" not in value,
        "Expected a printable OSC address beginning with /",
    )
    if outbound:
        require(not set(value).intersection("*?,[]{}"), "Use a single OSC address without patterns")
    return value


def encode_osc(path, tags, args):
    """One concrete OSC message. Each tag owns one JSON entry, even T, F, N and I."""
    require(
        isinstance(tags, str) and isinstance(args, list) and len(tags) == len(args) <= 64,
        "Use one argument per type tag, up to 64 arguments",
    )
    data = bytearray(_text(_path(path, True)) + _text("," + tags))
    for tag, a in zip(tags, args):
        if tag == "i":
            data.extend(struct.pack(">i", integer(a, -(2**31), 2**31 - 1)))
        elif tag in "fd":
            data.extend(struct.pack(">" + tag, number(a, 32 if tag == "f" else 64)))
        elif tag in "sS":
            data.extend(_text(a))
        elif tag == "b":
            require(isinstance(a, str), "Expected a base64 blob")
            value = base64.b64decode(a, validate=True)
            data.extend(struct.pack(">I", len(value)) + _pad(value))
        elif tag in CONSTANTS:
            require(a is CONSTANTS[tag], "Boolean or null argument does not match its tag")
        elif tag in SERIAL:
            fmt, lo, hi = SERIAL[tag]
            require(
                isinstance(a, str) and re.fullmatch("-?[0-9]{1,20}", a),
                "Use a quoted decimal string for a 64-bit integer or time tag",
            )
            data.extend(struct.pack(fmt, integer(int(a), lo, hi)))
        elif tag in "mr":
            require(
                isinstance(a, str) and re.fullmatch("[a-fA-F0-9]{8}", a),
                "Use eight hex digits for MIDI or RGBA",
            )
            data.extend(bytes.fromhex(a))
        elif tag == "c":
            require(isinstance(a, str) and len(a) == 1 and ord(a) <= 127, "Expected one ASCII character")
            data.extend(struct.pack(">I", ord(a)))
        else:
            raise ValueError("Unsupported OSC type tag")
        require(len(data) <= OSC_LIMIT, "OSC packet too long")
    return bytes(data)


class _Reader:
    def __init__(self, data):
        self.data, self.index = data, 0

    def take(self, n):
        end = self.index + n
        require(end <= len(self.data), "Truncated OSC field")
        self.index, start = end, self.index
        return self.data[start:end]

    def aligned(self, n):
        raw = self.take(n)
        require(not any(self.take(-n % 4)), "Nonzero padding")
        return raw

    def string(self):
        n = self.data.find(b"\0", self.index) - self.index
        require(0 <= n <= 2048, "Missing terminator or oversized string")
        return self.aligned(n + 1)[:-1].decode("utf-8")

    def arg(self, tag):
        if tag in "ifd":
            n = struct.unpack(">" + tag, self.take(8 if tag == "d" else 4))[0]
            return number(n, 64)
        if tag in "sS":
            return self.string()
        if tag == "b":
            return base64.b64encode(self.aligned(int.from_bytes(self.take(4), "big"))).decode()
        if tag in CONSTANTS:
            return CONSTANTS[tag]
        if tag in SERIAL:
            return str(struct.unpack(SERIAL[tag][0], self.take(8))[0])
        if tag in "mr":
            return self.take(4).hex()
        if tag == "c":
            return chr(integer(int.from_bytes(self.take(4), "big"), 0, 127))
        raise ValueError("Unknown OSC type")


def decode_osc(packet):
    """Flatten bundles for inspection only. Preserve timetags, never schedule commands."""
    events = []
    require(len(packet) <= OSC_LIMIT, "Oversized OSC packet")

    def visit(raw, depth=0, timetag=None):
        require(raw and len(raw) % 4 == 0 and depth <= 8, "Invalid OSC size or depth")
        reader = _Reader(raw)
        if raw.startswith(b"#bundle\0"):
            reader.take(8)
            stamp = str(int.from_bytes(reader.take(8), "big"))
            while reader.index < len(raw):
                size = int.from_bytes(reader.take(4), "big")
                visit(reader.take(size), depth + 1, stamp)
            return
        path = _path(reader.string())
        tags = reader.string()
        require(tags.startswith(",") and len(tags) <= 65 and len(events) < 128, "Invalid type list")
        args = [reader.arg(tag) for tag in tags[1:]]
        require(reader.index == len(raw), "Trailing OSC data")
        events.append(dict(path=path, tags=tags[1:], args=args, timeTag=timetag))

    visit(packet)
    return events


def _chunk(key, raw, children=False):
    return struct.pack("<HH", key, len(raw) | (0x8000 if children else 0)) + raw


def tracker_pair(index, name, position, timestamp, frame):
    """Generate one PSN_INFO and PSN_DATA pair for a manually specified point in metres."""
    integer(index, 0, 65535)
    integer(frame, 0, 255)
    integer(timestamp, 0, 2**64 - 1)
    require(
        isinstance(name, str) and "\0" not in name and 0 < len(name.encode()) <= 128,
        "Use a tracker name of up to 128 UTF-8 bytes",
    )
    require(isinstance(position, list) and len(position) == 3, "Enter XYZ metres")
    xyz = struct.pack("<3f", *(number(n) for n in position))
    header = _chunk(0, struct.pack("<QBBBB", timestamp, 2, 0, frame, 1))
    info = _chunk(2, _chunk(index, _chunk(0, name.encode()), True), True)
    data = _chunk(1, _chunk(index, _chunk(0, xyz), True), True)
    return (
        _chunk(PSN_INFO, header + _chunk(1, b"Open Ambilight") + info, True),
        _chunk(PSN_DATA, header + data, True),
    )


def _chunks(raw):
    # Little endian chunk id followed by 15-bit body length and the child flag.
    index, fields = 0, {}
    while index < len(raw):
        require(len(raw) - index >= 4, "Truncated PSN chunk")
        key, flags = struct.unpack_from("<HH", raw, index)
        index += 4
        end = index + (flags & 0x7FFF)
        require(end <= len(raw) and key not in fields, "Invalid or repeated PSN chunk")
        fields[key] = (bool(flags & 0x8000), raw[index:end])
        index = end
    return fields


def _field(fields, key, children=False):
    require(key in fields and fields[key][0] == children, "Wrong or absent PSN field")
    return fields[key][1]


def _name(raw):
    require(len(raw) <= 512, "Oversized PSN name")
    value = raw.rstrip(b"\0").decode("utf8")
    require("\0" not in value, "Invalid PSN name")
    return value


def decode_psn(raw):
    require(len(raw) <= PSN_LIMIT, "Oversized PSN datagram")
    root = _chunks(raw)
    require(len(root) == 1, "Expected one PSN packet")
    kind = next(iter(root))
    require(kind in (PSN_INFO, PSN_DATA), "Expected PSN info or data")
    fields = _chunks(_field(root, kind, True))
    header = _field(fields, 0)
    require(len(header) == 12, "Malformed PSN header")
    stamp, major, minor, frame, count = struct.unpack("<QBBBB", header)
    require(major == 2 and count, "Expected a PSN v2 frame")
    info = kind == PSN_INFO
    system = _name(_field(fields, 1)) if info else ""
    rows = _chunks(_field(fields, 2 if info else 1, True))
    require(len(rows) <= MAX_TRACKERS, "Too many trackers")
    trackers = {}
    for key in rows:
        row = _chunks(_field(rows, key, True))
        values = {}
        if info:
            values["name"] = _name(_field(row, 0))
        else:
            for code in row:
                if code in VECTOR:
                    value = _field(row, code)
                    require(len(value) == 12, "Expected three tracker coordinates")
                    coords = struct.unpack("<fff", value)
                    require(all(map(math.isfinite, coords)), "Invalid tracker vector")
                    values[VECTOR[code]] = list(coords)
                elif code == 3:
                    value = _field(row, 3)
                    require(len(value) == 4, "Invalid tracker status")
                    values["status"] = number(struct.unpack("<f", value)[0])
                elif code == 6:
                    value = _field(row, 6)
                    require(len(value) == 8, "Invalid tracker timestamp")
                    values["timestampUs"] = str(int.from_bytes(value, "little"))
        trackers[key] = values
    return kind, (stamp, frame, minor, count, system), trackers


class PsnMonitor:
    """Assemble distinct fragments per frame. A partial frame cannot refresh a position."""

    def __init__(self):
        self.last = {}
        self.pending = {}
        self.system = ""
        self.names = {}
        self.points = {}
        self.times = {}
        self.incomplete = self.frames = 0

    def expire(self, now):
        for kind, pending in list(self.pending.items()):
            if now - pending["start"] >= 0.5:
                self.incomplete += 1
                del self.pending[kind]

    def accept(self, raw, now):
        self.expire(now)
        kind, key, rows = decode_psn(raw)
        last = self.last.get(kind)
        if last and now - last[0] < 2:
            require(
                key[0] > last[1][0] or (key[0] == last[1][0] and 0 < (key[1] - last[1][1]) % 256 < 128),
                "Late or duplicate PSN frame",
            )
        current = self.pending.get(kind)
        if current and current["key"] != key:
            other = current["key"]
            require(
                key[0] > other[0] or (key[0] == other[0] and 0 < (key[1] - other[1]) % 256 < 128),
                "Inconsistent or late PSN fragment",
            )
            self.incomplete += 1
            current = None
        if not current:
            current = self.pending[kind] = {"start": now, "key": key, "rows": {}, "parts": 0}
        combined = current["rows"]
        require(
            (rows or key[3] == 1)
            and combined.keys().isdisjoint(rows)
            and len(rows) + len(combined) <= MAX_TRACKERS,
            "Invalid PSN fragment",
        )
        combined.update(rows)
        current["parts"] += 1
        if current["parts"] == key[3]:
            del self.pending[kind]
            self.last[kind] = (now, key)
            if kind == PSN_INFO:
                self.system, self.names = key[4], combined
            else:
                self.frames += 1
                self.points = combined
                self.times = {i: now for i in combined}

    def status(self, now):
        self.expire(now)
        tracks = []
        for index in sorted(self.points.keys() | self.names.keys()):
            row = self.points.get(index, {})
            age = max(0, round(1000 * (now - self.times[index]))) if index in self.times else None
            name = self.names.get(index, {}).get("name") or f"Tracker {index}"
            tracks.append(
                dict(
                    id=index,
                    name=name,
                    ageMs=age,
                    stale=age is None or age >= 1000,
                    **{"position": None, **row},
                )
            )
        return dict(
            system=self.system,
            trackers=tracks,
            frames=self.frames,
            incomplete=self.incomplete,
            pending=len(self.pending),
        )


def ma_signal(event, prefix, fader_range):
    """Observe one MA message. Executor inputs are distinct from object feedback.

    The general monitor has no binding profile. Preserve its possible one-part
    prefix literally. A dedicated Desk always requires its exact configured prefix.
    """
    if event["timeTag"] is not None:
        return
    path, tags, args = event["path"], event["tags"], event["args"]
    if prefix is None:
        first, _, rest = path[1:].partition("/")
        prefix = (
            first
            if rest and re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", first)
            and not re.fullmatch(r"(?:DataPool|Page)\d+", first)
            else ""
        )
    base = "/" + prefix + "/" if prefix else "/"
    if not path.startswith(base):
        return
    addr = path[len(base):]
    fixture = re.fullmatch(
        r"(?:DataPool[1-9]\d{0,5}/)?(?:Page[1-9]\d{0,5}/)?(Fader|Encoder|Key)[1-9]\d{0,5}", addr
    )
    if fixture and tags in ("i", "f", "T", "F"):
        n = int(args[0]) if tags in ("T", "F") else args[0]
        if fixture[1] == "Key":
            if n in (0, 1):
                return "Key input", path, "Pressed" if n else "Released"
            return
        if fixture[1] == "Encoder":
            if tags in ("i", "f") and -100 <= n <= 100:
                return "Encoder input", path, f"{n:+g}%"
            return
        if n < 0 or (fader_range and n > fader_range):
            return
        raw = str(n) if type(n) is int else f"{n:.8g}"
        val = f"{raw} raw" if not fader_range else f"{raw}/{fader_range} · {n / fader_range:.1%}"
        return "Executor", path, val
    # Console-local object paths are opaque. Never infer sequence or cue IDs.
    if not re.fullmatch(r"\d{1,6}(?:\.\d{1,6}){1,14}", addr) or tags not in ("si", "sis", "sif", "sii"):
        return
    name, mode = args[:2]
    if not re.fullmatch(r"[\w +.-]{1,48}", name):
        return
    address = path + " · " + name
    if tags in ("si", "sis") and mode in (0, 1):
        state = "Pressed" if mode else "Released"
        if tags == "sis":
            label = args[2] if len(args[2]) <= 128 else args[2][:127] + "…"
            state += " · " + label
        return "Button", address, state
    if tags == "sif" and mode in (1, 3) and 0 <= args[2] <= 100:
        # Preserve the physical display from the original snapshot format.
        return "Object fader", address, f"{args[2]:.1f}%" + (" · Onscreen" if mode == 1 else "")
    if tags == "sii" and 0 <= mode <= 3 and -100 <= args[2] <= 100:
        return "Fader delta", address, f"{args[2]:+d}% · mode {mode}"


def console_reading(event):
    """Decode only recognized feedback and passive MA inputs. No command execution."""
    if event["timeTag"] not in (None, "1"):
        return
    path, tags, args = event["path"], event["tags"], event["args"]
    if not path.startswith("/eos/out/"):
        return ma_signal(event, None, None)
    cue = r"([0-9]{1,6})/([0-9]{1,6}(?:\.[0-9]{1,4})?)"
    if match := re.fullmatch(r"/eos/out/event/cue/" + cue + r"/(fire|resume|stop)", path):
        if tags == "s":
            value = match[3] + " · " + args[0] if len(args[0]) <= 128 else "Long label · " + args[0][:128] + "…"
            return "Eos event", match[1] + "/" + match[2], value
    elif match := re.fullmatch(r"/eos/out/active/cue/" + cue, path):
        if tags == "f" and 0 <= args[0] <= 1:
            return "Eos active", match[1] + "/" + match[2], f"{args[0]:.1%}"
    elif match := re.fullmatch(r"/eos/out/pending/cue/" + cue + r"(?:/([0-9]{1,6}))?", path):
        if not tags:
            return "Eos pending", match[1] + "/" + match[2], ("Part " + match[3] if match[3] else "Pending")
    elif path in ("/eos/out/active/cue", "/eos/out/active/cue/"):
        if tags == "f" and 0 <= args[0] <= 1:
            return "Cue progress", "Global", f"{args[0]:.1%}"
    elif path in ("/eos/out/active/cue/text", "/eos/out/pending/cue/text") and tags == "s":
        return "Cue text", path.split("/")[3], args[0][:160]
    elif path == "/eos/out/active/chan" and tags == "is" and args[0] >= 0:
        return "Channel", str(args[0]), args[1][:160]
    elif match := re.fullmatch(r"/eos/out/active/wheel/([1-9]\d{0,5})", path):
        if tags == "sif" and 1 <= args[1] <= 6:
            return "Wheel", match[1], f"{args[0][:96]} · group {args[1]} · {args[2]:.8g}"
    elif match := re.fullmatch(r"/eos/out/param/([A-Za-z0-9_.-]{1,48})", path):
        if tags == "fff" and args[1] <= args[0] <= args[2]:
            return "Parameter", match[1], f"{args[0]:.8g} · range {args[1]:.8g} to {args[2]:.8g}"


def console_key(kind, address, rows):
    """Latest event per list and kind. Parameter observations cannot identify a fixture."""
    if kind == "Channel":
        # Treat a selection notification as a boundary, even when a channel repeats.
        for key in list(rows):
            if key[0] in ("Channel", "Wheel", "Parameter"):
                del rows[key]
    if kind in ("Version", "Session"):
        return kind, ""
    return kind, address.split("/")[0] if kind.startswith("Eos ") else address


class OscMonitor:
    def __init__(self):
        self.events = deque(maxlen=24)
        self.messages = 0
        self.values = {}
        self.desks = {}

    def accept(self, raw, now):
        for event in decode_osc(raw):
            self.messages += 1
            self.events.appendleft((event, now))
            if reading := console_reading(event):
                kind, address, value = reading
                key = console_key(kind, address, self.desks)
                self.desks.pop(key, None)
                if len(self.desks) >= 64:
                    self.desks.pop(next(iter(self.desks)))
                self.desks[key] = (now, kind, address, value)
            path = event["path"]
            if path in METHODS and event["tags"] == METHODS[path][0]:
                self.values[path] = event["args"]

    def status(self, now):
        return dict(
            messages=self.messages,
            desks=[dict(kind=k, address=a, value=v, ageMs=max(0, round((now - t) * 1000)))
                   for t, k, a, v in reversed(self.desks.values())],
            events=[dict(event, ageMs=max(0, round((now - t) * 1000))) for event, t in self.events],
        )


METHODS = {
    "/open-ambilight/preview/cue": ("s", "Cue label for preview"),
    "/open-ambilight/preview/level": ("f", "Preview level"),
    "/open-ambilight/preview/position": ("fff", "Preview position in metres"),
}


def query_tree(values):
    tree = {"FULL_PATH": "/", "CONTENTS": {}}
    for path, (tags, description) in METHODS.items():
        node = tree
        prefix = ""
        for part in path[1:].split("/"):
            prefix += "/" + part
            node = node.setdefault("CONTENTS", {}).setdefault(part, {"FULL_PATH": prefix})
        node.update(TYPE=tags, DESCRIPTION=description, ACCESS=3)
        if path in values:
            node["VALUE"] = values[path]
    return tree
