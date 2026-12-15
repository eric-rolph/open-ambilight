"""Check recorded programming against two real UDP receivers. No configurable destination."""
import argparse
import base64
from contextlib import ExitStack
from dataclasses import dataclass, replace
import hashlib
import json
import math
from pathlib import Path
import socket
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge
from scripts import console_input

HOST = "127.0.0.1"
UNIVERSES = (1, 3, 4, 7)
STEP = 25
DURATION = 23000


@dataclass(frozen=True)
class Look:
    pose: tuple[int, int, int]  # pan, tilt, zoom in degrees
    indexed: int
    drive: int
    fixed: int
    zone: tuple[int, int, int]  # RGB wash zone 3, 8-bit source
    pixel: tuple[int, int, int]  # RGB strip cell 3


# Independent expectations. No lookup through Studio's claims, channel map or decoder.
# Rivale Standard V117 stationary selectors and exact index/spin endpoints.
MAIN = Look((27, 12, 18), 24, 0x4000, 14, (0, 0, 102), (0, 0, 153))
ONLY = Look((-15, -16, 32), 44, 0xBDFF, 34, (0, 153, 0), (51, 51, 51))
A = Look((38, 16, 26), 64, 0xC200, 74, (153, 153, 0), (102, 0, 0))
B = Look((-18, -24, 40), 54, 0x7FFF, 84, (0, 204, 0), (0, 255, 255))
PARTIAL = replace(B, pose=(38, -24, 40), zone=(0, 153, 0), pixel=(255, 0, 0))
CUE_RELEASE = replace(MAIN, indexed=0, drive=0, fixed=0, zone=(255, 0, 0), pixel=(0, 51, 0))
LOOKS = [
    (0, "Opening", MAIN),
    (2000, "Cue only", ONLY),
    (4000, "Restore", MAIN),
    (6000, "A takes over", A),
    (8000, "B takes over", B),
    (10000, "A asserts pan, zone intensity and strip color", PARTIAL),
    (12000, "A reclaims fixed wheel", replace(PARTIAL, fixed=A.fixed)),
    (12150, "A reclaims strip intensity", replace(PARTIAL, fixed=A.fixed, pixel=A.pixel)),
    (12300, "A reclaims zone color", replace(PARTIAL, fixed=A.fixed, pixel=A.pixel, zone=A.zone)),
    (12500, "B asserts all", B),
    (13000, "A asserts all", A),
    (15000, "A releases four fields", replace(A, pose=(-18, 16, 26), fixed=B.fixed,
                                              zone=(204, 204, 0), pixel=(0, 102, 102))),
    (17000, "A off", B),
    (18000, "Main releases under B", B),
    (19000, "B off reveals main", CUE_RELEASE),
]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def playhead(ms):
    # Seek backwards into the three individual reclaims. Blackout freezes the player.
    if ms < 21000:
        return ms
    return ms - 8600 - max(0, min(250, ms - 22500))


def reference(t):
    return next(row for row in reversed(LOOKS) if t >= row[0])


def expect_slots(u, actual, expected):
    if actual != expected:
        require(len(actual) == 512, f"Short U{u} packet")
        slot = next(i for i, (a, b) in enumerate(zip(actual, expected)) if a != b)
        raise ValueError(f"U{u}.{slot + 1} expected {expected[slot]}, got {actual[slot]}")


def hold_mask(address, channels):
    result = bytearray(64)
    for slot in channels:
        bit = address + slot - 2
        result[bit // 8] |= 1 << (bit % 8)
    return bytes(result)


# The selector stays in place but the spinning drive must stop. RGB, shutter,
# intensity and internal program controls must never survive writer loss.
MASK = (hold_mask(471, [1, 2, 3, 4, 10, 11, 12, 13, 14, 19, 21, 24, 26, 27, 29, *range(31, 42)])
        + bytes(128) + hold_mask(55, [1, 2, 3, 4, 13]))


def slots(look, pose, dark=False):
    """Reference fixtures at U1.471 and U7.55. A four-pixel strip starts at U3.507."""
    head = bytearray(42)
    struct.pack_into(">HH", head, 0, *pose[:2])
    struct.pack_into(">HH", head, 9, pose[2], 0x8000)  # zoom and neutral focus
    struct.pack_into(">BHB", head, 20, look.indexed, 0 if dark else look.drive, look.fixed)
    head[39:41] = bytes((59, 96))  # 4B at 23%, module -25%
    wash = bytearray(54)
    struct.pack_into(">HH", wash, 0, 0x8000, 0x8000)
    wash[12] = 116  # 20 degrees on a 7.3–35.2 degree lens
    strip = bytes(12)
    if not dark:
        head[6:9] = bytes((15, 204, 204))
        # Rogue R2X 54 MS. Controls precede five 16-bit RGBW zones.
        wash[5:8] = bytes((255, 255, 22))
        red, white = (255, 0, 0, 0), (0, 0, 0, 255)
        # The six-cell Q2 fan is ordered by fixture and then cells 2, 1, 4.
        first, fourth = ((204, 0, 0, 0), (153, 0, 0, 0)) if look == ONLY else (red, red)
        for i, rgbw in enumerate((first, red, (*look.zone, 0), fourth, white)):
            struct.pack_into(">4H", wash, 14 + 8 * i, *(n * 257 for n in rgbw))
        green = bytes((0, 51, 0))
        strip = green + bytes((0, 0, 102 if look == ONLY else 51)) + bytes(look.pixel)
        strip += bytes(3) if look == ONLY else green
    return {1: bytes(470) + head, 3: bytes(506) + strip[:6], 4: strip[6:] + bytes(506),
            7: bytes(54) + wash + bytes(404)}


def checked_pose(head, target, prior, dark, ms, changes, velocity):
    """Check settling and speed independently of Studio's motor filter."""
    words = (*struct.unpack_from(">HH", head, 470), struct.unpack_from(">H", head, 479)[0])
    for i, (axis, span, home, limit, acceleration) in enumerate((
        ("pan", 540, 270, 155, 830), ("tilt", 270, 135, 115, 630), ("zoom", 48, -4, None, None),
    )):
        # Half of one 16-bit step. Target angles need not land exactly on a word.
        ideal = (target[i] + home) * 65535 / span
        if prior:
            last, prev_target = prior
            if dark:
                require(words[i] == last[i], axis + " moved in blackout")
                continue
            if target[i] != prev_target[i]:
                changes[i] = ms
            if limit:
                delta = words[i] - last[i]
                scale = 65535 / span
                require(abs(delta) <= math.ceil(limit * STEP / 1000 * scale), axis + " speed exceeded")
                # Each quantized position contributes at most half a word.
                maximum = acceleration * (STEP / 1000) ** 2 * scale + 2
                require(abs(delta - velocity[i]) <= maximum, axis + " acceleration exceeded")
                velocity[i] = delta
            else:
                # A first-order lens with a rate of 11/s. Compare the actual
                # word to the next possible range from the previous word.
                after = ideal + (last[i] - ideal) * math.exp(-11 * STEP / 1000)
                require(abs(words[i] - after) <= 1, "Unexpected zoom response")
            # Allow braking when an interrupted move reverses. At 155°/s and
            # 830°/s² a pan can take 187 ms to stop. Zoom has no inertia.
            if not limit or changes[i] is None or ms - changes[i] >= 200:
                require(abs(words[i] - ideal) <= abs(last[i] - ideal) + 1, axis + " moved away from target")
        # A seek can interrupt travel. Do not treat an unsettled sample as an instant move.
        if changes[i] is None or ms - changes[i] >= 1500:
            require(abs(words[i] - ideal) <= 0.50001, f"{axis} missed {target[i]} degrees")
    return words


def verify(frames):
    require(len(frames) == DURATION // STEP, "Wrong number of player frames")
    prior, changes = None, [None] * 3
    velocity = [0, 0]
    checked = []
    visits = []
    for ms, row in zip(range(0, DURATION, STEP), frames):
        t = playhead(ms)
        start, label, look = reference(t)
        dark = 22500 <= ms < 22750
        try:
            require(row["ms"] == ms and abs(row["time"] * 1000 - t) < 0.001, "Bad player clock")
            require(row["cue"] == 1 + sum(t >= at for at in (2000, 4000, 18000)), "Wrong cue")
            require(row["blackout"] is dark, "Unexpected blackout state")
            raw = base64.b64decode(row["packet"], validate=True)
            require(len(raw) == 8 + 578 * 4 and raw[:8] == struct.pack(">4sHH", b"OAD2", 4, 0),
                    "Bad OAD2 header")
            require(raw[-256:] == MASK, "Wrong hold mask for this fixture patch")
            actual = dict(struct.iter_unpack(">H512s", raw[8:-256]))
            require(tuple(actual) == UNIVERSES, "Unexpected patch addresses")
            pose = checked_pose(actual[1], look.pose, prior, dark, ms, changes, velocity)
            expected = slots(look, pose, dark)
            for u in UNIVERSES:
                expect_slots(u, actual[u], expected[u])
            if start == t or ms in (21000, 22500, 22750):
                visits.append({"hostMs": ms, "showMs": t, "look": label, "blackout": dark,
                               "targetDegrees": look.pose, "observedWords": pose,
                               "wheelBytes": list(expected[1][490:494]),
                               "zoneRgbw16": struct.unpack_from(">4H", expected[7], 84),
                               "stripCellRgb": list(expected[4][:3])})
            checked.append((raw, expected))
            prior = pose, look.pose
        except ValueError as exc:
            raise ValueError(f"{ms} ms ({label}): {exc}") from exc
    return checked, slots(look, pose, dark=True), visits


class Receiver:
    def __init__(self, stack, art):
        self.art = art
        self.name = "artnet" if art else "sacn"
        self.count = 0
        self.start = 0 if art else 257
        self.sock = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
        self.sock.bind((HOST, 0))
        self.sock.settimeout(2)
        encoder = bridge.ArtNetBridge if art else bridge.SacnBridge
        self.sender = encoder(HOST, start_universe=self.start, port=self.sock.getsockname()[1], source_ip=HOST)
        stack.callback(self.sender.close)
        require(self.sender._sock.getsockname()[0] == HOST, "Sender must bind to loopback")

    def read(self, index, expected, terminated=False):
        seen = set()
        parser = console_input.artdmx if self.art else console_input.sacn
        for _ in UNIVERSES:
            packet, source = self.sock.recvfrom(2048)
            require(source == self.sender._sock.getsockname(), "Unexpected UDP source")
            msg = parser(packet)
            require(msg is not None, "Receiver rejected packet")
            u = msg.universe - self.start + 1
            require(u in UNIVERSES and u not in seen, "Missing or duplicate universe")
            seen.add(u)
            require(msg.terminated is terminated, "Wrong termination flag")
            require(msg.sequence == (index % 255 + 1 if self.art else index % 256), "Sequence error")
            expect_slots(u, msg.slots, expected[u])
            self.count += 1


def loopback(checked, stop):
    route = bridge.STUDIO_ROUTE
    with ExitStack() as stack:
        art, sacn = Receiver(stack, True), Receiver(stack, False)
        desk = bridge.StudioDmx(art.sender, sacn.sender)
        token = desk.request(route + "/open", "open", b"")["token"]
        stamps = []
        for i, (packet, expected) in enumerate(checked):
            try:
                desk.request(route, token, packet)
                art.read(i, expected)
                sacn.read(i, expected)
                stamps.append(time.monotonic())
            except (ValueError, TimeoutError) as exc:
                raise ValueError(f"Frame {i} on loopback: {exc}") from exc
        desk.request(route + "/stop", token, b"")
        for i in range(6):
            if i < 3:
                art.read(len(checked) + i, stop)
            sacn.read(len(checked) + i, stop, terminated=i >= 3)
        for r in (art, sacn):
            r.sock.setblocking(False)
            try:
                r.sock.recvfrom(2048)
            except BlockingIOError:
                continue
            raise ValueError("Surplus " + r.name + " packet")
        gaps = sorted((b - a) * 1000 for a, b in zip(stamps, stamps[1:]))
        return {"artDmx": art.count, "sacn": sacn.count, "terminations": 3 * len(UNIVERSES),
                "slotBytesCompared": (art.count + sacn.count) * 512,
                "p99IntervalMs": round(gaps[math.ceil(len(gaps) * 0.99) - 1], 3),
                "maxIntervalMs": round(gaps[-1], 3)}


def render(artifacts=None):
    with TemporaryDirectory() as folder:
        path = Path(folder) / "frames.json"
        args = ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/tracking_wire.ts", str(path)]
        if artifacts is not None:
            args.append(folder)
        subprocess.run(args, check=True, cwd=ROOT, timeout=60)
        if artifacts is not None:
            for name in ("Tracking.show.json", "Equipment-check.csv"):
                artifacts[name] = (path.parent / name).read_bytes()
        return json.loads(path.read_bytes())


def swatch(rgb):
    peak = max(rgb)
    if not peak:
        return "Off"
    color = {(1, 0, 0): "Red", (0, 1, 0): "Green", (0, 0, 1): "Blue", (1, 1, 1): "White",
             (1, 1, 0): "Yellow", (0, 1, 1): "Cyan"}[tuple(v // peak for v in rgb)]
    return f"{color} {round(peak * 100 / 255)}%"


def expected_results(report):
    lines = [
        "# Tracking bench | Expected output",
        "",
        "**Software rehearsal only. Four physical spans remain unverified.** Open "
        "[Tracking.show.json](Tracking.show.json) in Studio with hardware output disconnected. "
        "The three virtual fixtures are enabled, the master is at 100% and some cells reach full level. "
        "No output route is included. Keep the original file for comparison.",
        "",
        "Choose **Live → Replay** for the recorded playback handoffs. Playing the main cues alone "
        "omits A and B. The table uses target angles in degrees. A moving head takes time to reach "
        "its target. The JSON report records the actual motor words at each event.",
        "",
        "## Cue and playback decisions",
        "",
        "| Show time (s) | Decision | Pan | Tilt | Zoom | Fixed slot | Indexed slot and motion | Wash 3 | Strip 3 |",
        "| ---: | --- | ---: | ---: | ---: | ---: | --- | --- | --- |",
    ]
    drives = {0: "Open", 0x4000: "2 · index 50%", 0xBDFF: "4 · forward 1%",
              0xC200: "6 · reverse 1%", 0x7FFF: "5 · index 100%"}
    for start, label, look in LOOKS:
        pan, tilt, zoom = look.pose
        fixed = str(look.fixed // 10) if look.fixed else "Open"
        lines.append(f"| {start / 1000:.3f} | {label} | {pan}° | {tilt}° | {zoom}° | {fixed} "
                     f"| {drives[look.drive]} | {swatch(look.zone)} | {swatch(look.pixel)} |")
    lines.extend([
        "",
        "## Check adjacent channels",
        "",
        "- **Rivale · U1.471–512** stays white at 80%. Blade 4B holds at 23% and the module at −25%. "
        "The preview dots never select a physical wheel. The indexed slot numbers above refer to the actual mapping.",
        "- **Rogue · U7.55–108** holds pan and tilt at 0° and zoom at 20°. Zones 1, 2 and 4 are red "
        "at 100%. Zone 5 stays white at 100%.",
        "- **RGB strip · U3.507–512 and U4.1–6** has green cells 1 and 4 and blue cell 2, all at 20%. "
        "Cell 3 starts on U4.1.",
        "- **Cue-only fan, 2.000–4.000 s** overrides the neighboring levels once. In cell order 2, 1, 4 "
        "the wash receives 100%, 80%, 60% and the strip receives 40%, 20%, 0%. Cell 3 follows the table. "
        "Each cell restores its prior level at 4.000 s.",
        "",
        "## Extra player checks",
        "",
        "The automated test seeks at host time 21.000 s to show time 12.400 s, just after the three "
        "selective pickups. At host time 22.500 s it freezes the clock for 250 ms, blacks out all emitters, "
        "parks the wheel drive and holds position. Restore resumes at show time 13.900 s. "
        "These player commands are external to the saved take. Stop sends three dark repeats per universe "
        "and three sACN terminations.",
        "",
        "## Physical record",
        "",
        "[Equipment-check.csv](Equipment-check.csv) is a blank planning worksheet. The loopback run supplies "
        "no physical observations. After separate patch and route review, export a fresh worksheet from "
        "**Control coverage → Protocols → Equipment check** for the actual hardware. An unrouted sheet "
        "cannot qualify a span. Keep equipment observations separate from these expectations.",
        "",
        "## Linked software evidence",
        "",
        f"The [receiver report](Loopback.json) covers {report['frames']} player frames and "
        f"{report['slotBytesCompared']:,} slot bytes across Art-Net and sACN. The measured interval "
        f"between completed receiver sets reached {report['p99IntervalMs']:.3f} ms at p99 and "
        f"{report['maxIntervalMs']:.3f} ms at maximum. These timings exclude rendering, network switches "
        "and physical fixtures.",
        "",
        "| Material | SHA-256 |",
        "| --- | --- |",
    ])
    for name, digest in report["benchFiles"].items():
        lines.append(f"| {name} | `{digest}` |")
    lines.append(f"| Rendered OAD2 stream | `{report['oad2Sha256']}` |")
    return "\n".join(lines) + "\n"


def write_bench(folder, artifacts, report):
    report["benchFiles"] = {name: hashlib.sha256(data).hexdigest() for name, data in artifacts.items()}
    report["physicalVerification"] = False
    folder.mkdir(parents=True, exist_ok=False)
    for name, data in artifacts.items():
        with (folder / name).open("xb") as handle:
            handle.write(data)
    with (folder / "Expected-results.md").open("x", encoding="utf-8") as handle:
        handle.write(expected_results(report))
    with (folder / "Loopback.json").open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--bench-dir", type=Path,
                        help="Create a fresh folder with the tested Studio show, expectations and blank worksheet.")
    args = parser.parse_args()
    if args.output and args.output.exists():
        parser.error("Choose a fresh report path.")
    if args.bench_dir and args.bench_dir.exists():
        parser.error("Choose a fresh bench folder.")
    if args.output and args.bench_dir and args.output.resolve().is_relative_to(args.bench_dir.resolve()):
        parser.error("Choose a separate output path for the additional report.")
    artifacts = {} if args.bench_dir else None
    checked, stop, visits = verify(render(artifacts))
    wire = loopback(checked, stop)
    report = {"verified": True, "scope": "Pre-rendered 40 Hz player. Local UDP only. No hardware.",
              "frames": len(checked), "universes": UNIVERSES,
              "oad2Sha256": hashlib.sha256(b"".join(raw for raw, _ in checked)).hexdigest(),
              **wire, "events": visits}
    if args.bench_dir:
        write_bench(args.bench_dir, artifacts, report)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("x", encoding="utf-8") as handle:
            json.dump(report, handle, indent=2)
    print(json.dumps({k: v for k, v in report.items() if k != "events"}))


if __name__ == "__main__":
    main()
