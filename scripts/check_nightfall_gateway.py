"""Run the fixed Nightfall first-drop lighting test using only IPv4 loopback UDP.

No configurable peers, external shows or device access. The test never sends a
broadcast. Only a fresh evidence directory may be written.
"""

import argparse
import base64
from collections import Counter
from contextlib import ExitStack
from hashlib import sha256
import json
import math
from pathlib import Path
import socket
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge  # noqa: E402
from scripts import check_stage_gateway as paired  # noqa: E402
from scripts import console_input as decoder  # noqa: E402

HOST = "127.0.0.1"
UNIVERSES = 101
FRAMES = 80
PLAN = dict(
    version=2,
    transport=dict(sourceIp=HOST, sacnPriority=118, artSyncPrefix=24, sacnSync=880),
    routes=[
        dict(protocol="artnet", ip=HOST, first=1, last=101, start=0),
        dict(protocol="sacn", ip=HOST, first=1, last=101, start=257),
    ],
)
ART_SYNC = b"Art-Net\0\x00\x52\x00\x0e\x00\x00"

# Independent reference offsets for the extended production. One-based within
# each personality. A mode or disconnect-policy change requires a bench review.
# Count, starting universe, width, cell count, pan, tilt, tilt span, zoom,
# zoom endpoints, dimmer, CMY in RGB order, and slots held on disconnect.
BANKS = {
    "rivale-65": (
        96,
        1,
        65,
        1,
        1,
        3,
        270,
        11,
        (4, 52),
        9,
        (19, 21, 23),
        (1, 2, 3, 4, 11, 12, 13, 14, 17, 25, 32, 35, 37, 38, 39, 42, *range(45, 65)),
    ),
    "vl3600-54": (
        48,
        15,
        54,
        1,
        3,
        5,
        270,
        9,
        (5.5, 50),
        1,
        (11, 13, 12),
        (*range(3, 11), 14, 15, 16, 18, *range(28, 38), 44, *range(48, 53)),
    ),
    "rogue-r2x-wash-15": (24, 21, 15, 1, 1, 3, 230, 14, (7.3, 35.2), 6, (), (1, 2, 3, 4, 14)),
    "lucius-68": (
        24,
        22,
        68,
        1,
        1,
        3,
        250,
        31,
        (5.5, 50),
        36,
        (5, 7, 9),
        (1, 2, 3, 4, 11, 13, 15, 18, 21, 26, 29, 30, 31, 32, 39, 40, 41, 42, *range(47, 65)),
    ),
    "rgb64": (128, 36, 192, 64, 0, 0, 0, 0, None, 0, (), ()),
    "x4-bar-20-89": (48, 26, 89, 20, 0, 1, 210, 9, (50, 7), 4, (), (1, 2, 9)),
    "rgb8": (32, 100, 24, 8, 0, 0, 0, 0, None, 0, (), ()),
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def render():
    with TemporaryDirectory() as temp:
        output = Path(temp) / "render.json"
        subprocess.run(
            ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/nightfall_gateway.ts", str(output)],
            cwd=ROOT,
            check=True,
            timeout=120,
        )
        return json.loads(output.read_bytes())


def assignment(units):
    masks = bytearray(64 * UNIVERSES)
    positions = []
    for mode, (count, first, width, cells, *rest) in BANKS.items():
        for i in range(count):
            u, local = divmod(i, 16 if mode == "rgb8" else 512 // width)
            positions.append((mode, first + u, 1 + local * width, width, cells))
            for slot in rest[-1]:
                bit = (first + u - 1) * 512 + local * width + slot - 1
                masks[bit // 8] |= 1 << (bit % 8)
    actual = [(u["mode"], u["universe"], u["slot"], u["channels"], u["cells"]) for u in units]
    require(actual == positions, "Nightfall assignment differs from the reviewed 400-fixture reference")
    return bytes(masks)


def inspect_unit(mode, data, rgb, target):
    _, _, width, cells, pan, tilt, span, zoom, limits, dimmer, cmy, _ = BANKS[mode]
    require(len(data) == width and len(rgb) == cells * 3, "Incomplete fixture or RGB record")
    if not dimmer:
        if rgb != data:
            offset = next(i for i, (a, b) in enumerate(zip(rgb, data)) if a != b)
            raise ValueError(f"RGB cell {1 + offset // 3}, component {'RGB'[offset % 3]}")
        return

    def read(slot, fine=True):
        return int.from_bytes(data[slot - 1 : slot + int(fine)], "big")

    def angle(slot, value, left, right, fine, name):
        scale = 65535 if fine else 255
        fraction = max(0, min(1, (value - left) / (right - left)))
        require(abs(read(slot, fine) - scale * fraction) <= 0.500001, f"{name} at offset {slot}")

    if pan:
        angle(pan, target[0], -270, 270, True, "Pan")
    angle(tilt, target[1], -span / 2, span / 2, True, "Tilt")
    angle(
        zoom,
        target[2] if target[2] is not None else min(limits),
        *limits,
        mode not in ("x4-bar-20-89", "rogue-r2x-wash-15"),
        "Zoom",
    )
    peak = max(rgb)
    require(read(dimmer) == peak * 257, f"Dimmer at offset {dimmer}")
    if cmy:
        fine = mode != "vl3600-54"
        scale = 65535 if fine else 255
        for slot, value in zip(cmy, rgb):
            expected = (peak - value) * scale / peak if peak else 0
            require(abs(read(slot, fine) - expected) <= 0.500001, f"CMY at offset {slot}")
    else:
        for cell in range(cells):
            colors = rgb[3 * cell : 3 * cell + 3]
            white = min(colors)
            start = (9 if cells == 20 else 8) + 4 * cell
            for i, level in enumerate((*[c - white for c in colors], white)):
                value = 255 * level / peak if peak else 0
                require(
                    abs(data[start + i] - value) <= 0.500001, f"RGBW cell {cell + 1}, offset {start + i + 1}"
                )


def check_show(show):
    units, frames = show["units"], show["frames"]
    mask = assignment(units)
    require(len(frames) == FRAMES, "Wrong rehearsal duration")
    result = []
    for i, frame in enumerate(frames):
        ms = 29000 + i * 25
        cue = 5 if ms < 29975 else 6 if ms < 30225 else 7
        require((frame["ms"], frame["cue"]) == (ms, cue), f"Wrong transition at {ms} ms")
        wire = base64.b64decode(frame["wire"], validate=True)
        colors = base64.b64decode(frame["rgb"], validate=True)
        require(len(frame["motors"]) == 400 and len(colors) == 28800, "Missing target samples")
        require(
            wire[:8] == b"OAD2\x00e\x00\x00" and wire[8 + 514 * UNIVERSES :] == mask, "Unexpected hold mask"
        )
        levels = {}
        for index in range(UNIVERSES):
            start = 8 + 514 * index
            require(
                int.from_bytes(wire[start : start + 2], "big") == index + 1, "Incorrect universe directory"
            )
            levels[index + 1] = wire[start + 2 : start + 514]
        cursor = 0
        for unit, aim in zip(units, frame["motors"]):
            u, offset = unit["universe"], unit["slot"] - 1
            end = cursor + 3 * unit["cells"]
            try:
                inspect_unit(
                    unit["mode"], levels[u][offset : offset + unit["channels"]], colors[cursor:end], aim
                )
            except ValueError as exc:
                raise ValueError(f"{ms} ms · {unit['fixture']} · U{u}.{offset + 1} · {exc}") from exc
            cursor = end
        result.append((wire, levels))
    held = {
        u: bytes(v if mask[(u - 1) * 64 + j // 8] & (1 << (j % 8)) else 0 for j, v in enumerate(slots))
        for u, slots in result[-1][1].items()
    }
    return result, held


class LocalCable:
    """Keep bridge encoders and scheduling intact, force every send to one test socket."""

    def __init__(self, stack, port, sent):
        self.port = port
        self.sent = sent
        self.tx = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
        self.tx.bind((HOST, 0))

    def setblocking(self, value):
        self.tx.setblocking(value)

    def setsockopt(self, *args):
        # The ArtSync packet is redirected to unicast just like the level data.
        require(
            args in [(socket.SOL_SOCKET, socket.SO_BROADCAST, n) for n in (0, 1)], "Unexpected socket option"
        )

    def sendto(self, data, dest):
        expected = (
            ("127.0.0.255", 6454)
            if data == ART_SYNC
            else (HOST, 6454)
            if data.startswith(b"Art-Net")
            else (HOST, 5568)
        )
        require(dest == expected, "Bridge attempted an unexpected destination")
        self.sent.append((time.monotonic_ns(), self.tx.getsockname(), dest, data))
        return self.tx.sendto(data, (HOST, self.port))

    def close(self):
        self.tx.close()


def collect(checked):
    sent = []
    received = []
    with ExitStack() as stack:
        rx = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
        rx.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
        rx.bind((HOST, 0))
        rx.settimeout(1)
        port = rx.getsockname()[1]

        def cable(ip, requested_port=0):
            require(ip == HOST and requested_port in (0, 6454), "Unexpected interface")
            return LocalCable(stack, port, sent)

        with patch.object(bridge, "_dmx_socket", cable):
            routes = bridge.StudioRoutes(PLAN)
        stack.callback(routes.close)
        desk = bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)
        route = bridge.STUDIO_ROUTE
        lease = desk.request(route + "/open", "open", b"")
        require(lease["routePlan"] == PLAN and lease["holdMask"], "Unexpected bridge handshake")
        token = lease["token"]

        def drain():
            while len(received) < len(sent):
                data, peer = rx.recvfrom(2048)
                received.append((time.monotonic_ns(), peer, data))

        # Drain each release separately as well, to support hosts with small UDP queues.
        transmit = routes.transmit

        def monitored(*args, **kwargs):
            transmit(*args, **kwargs)
            drain()

        routes.transmit = monitored
        for wire, _ in checked:
            desk.request(route, token, wire)
        desk.request(route + "/stop", token, b"")
        try:
            desk.request(route, token, checked[-1][0])
        except PermissionError:
            pass
        else:
            raise ValueError("Revoked lease accepted another frame")
        rx.setblocking(False)
        try:
            rx.recvfrom(2048)
        except BlockingIOError:
            pass
        else:
            raise ValueError("Unexpected surplus UDP packet")
    return sent, received


def check_packets(sent, received, checked, held):
    count = (UNIVERSES * 2 + 2) * FRAMES + 3 * (UNIVERSES * 3 + 1)
    require(len(sent) == len(received) == count, "Wrong packet count")
    for i, ((_, source, _, expected), (_, peer, data)) in enumerate(zip(sent, received)):
        require(source == peer and expected == data, f"Received payload or source changed at packet {i + 1}")
    index = 0
    cid = None
    completions = []
    for frame in range(FRAMES + 6):
        releasing = frame >= FRAMES
        terminating = frame >= FRAMES + 3
        target = held if releasing else checked[frame][1]
        for u in range(1, UNIVERSES + 1):
            if not terminating:
                pulse = decoder.artdmx(received[index][2])
                require(
                    pulse
                    and pulse.universe == u - 1
                    and pulse.sequence == frame + 1
                    and pulse.slots == target[u],
                    f"Bad ArtDmx frame {frame} U{u}",
                )
                index += 1
            level = decoder.sacn(received[index][2], extended=True)
            require(
                level
                and not level.pap
                and level.sequence == frame
                and level.universe == 256 + u
                and level.priority == 118
                and level.sync == (0 if releasing else 880)
                and level.fallback == (not releasing)
                and level.terminated == terminating
                and level.slots == target[u],
                f"Bad sACN frame {frame} U{u}",
            )
            cid = cid or level.identity
            require(cid == level.identity, "sACN sender identity changed")
            index += 1
        if not terminating:
            require(received[index][2] == ART_SYNC, "Expected ArtSync after all level data")
            index += 1
        if not releasing:
            raw = received[index][2]
            require(
                len(raw) == 49
                and raw[18:22] == b"\0\0\0\x08"
                and raw[22:38] == cid
                and raw[40:] == struct.pack(">IBHxx", 1, frame, 880),
                "Missing or incorrect sACN sync",
            )
            index += 1
            completions.append(received[index - 1][0])
    require(index == count, "Unexpected release layout")
    gaps = sorted((b - a) / 1e6 for a, b in zip(completions, completions[1:]))
    return dict(
        totalDatagrams=count,
        activeLevelPackets=FRAMES * 2 * UNIVERSES,
        holdReleasePackets=6 * UNIVERSES,
        sacnTerminations=3 * UNIVERSES,
        artSync=FRAMES + 3,
        sacnSync=FRAMES,
        comparedSlotBytes=(count - 2 * FRAMES - 3) * 512,
        revokedWriterRejected=True,
        p95FrameCompletionIntervalMs=round(gaps[math.ceil(len(gaps) * 0.95) - 1], 3),
        maxFrameCompletionIntervalMs=round(max(gaps), 3),
        intervalsOver50ms=sum(g > 50 for g in gaps),
    )


def evidence(sent, received, folder):
    # Only normal playback belongs in paired comparison. The separate check
    # above also verifies the release and termination records.
    plan = folder / "routes.json"
    plan.write_text(json.dumps(PLAN, indent=2), encoding="utf-8")
    paths = []
    for receiver in (False, True):
        path = folder / ("receiver.pcap" if receiver else "sender.pcap")
        paths.append(path)
        with path.open("xb") as out:
            out.write(struct.pack("<IHHIIII", 0xA1B23C4D, 2, 4, 0, 0, 65535, 101))
            for i, (ts, source, (address, port), data) in enumerate(sent[: FRAMES * (UNIVERSES * 2 + 2)]):
                if receiver:
                    ts, source, data = received[i]
                raw = (
                    struct.pack(
                        ">BBHHHBBH4s4sHHHH",
                        0x45,
                        0,
                        len(data) + 28,
                        0,
                        0,
                        64,
                        17,
                        0,
                        socket.inet_aton(source[0]),
                        socket.inet_aton(address),
                        source[1],
                        port,
                        len(data) + 8,
                        0,
                    )
                    + data
                )
                out.write(struct.pack("<IIII", *divmod(ts - sent[0][0], 1_000_000_000), len(raw), len(raw)))
                out.write(raw)
    return paired.compare(paired.decode(plan, *paths), 50, FRAMES, 25)


def rehearse(folder, show):
    frames, held = check_show(show)
    sent, received = collect(frames)
    measurements = check_packets(sent, received, frames, held)
    observed = evidence(sent, received, folder)
    (folder / "comparison.json").write_text(json.dumps(observed, indent=2) + "\n", encoding="utf-8")
    report = dict(
        schema="open-ambilight/nightfall-gateway/1",
        physicalQualification=False,
        transport="Loopback UDP with synthetic IP headers and redirected sync destinations",
        preRendered=True,
        showStartMs=29000,
        showEndExclusiveMs=31000,
        source="Nightfall measured rehearsal",
        fixtures=len(show["units"]),
        universes=UNIVERSES,
        frames=FRAMES,
        fixturesByMode=dict(Counter(u["mode"] for u in show["units"])),
        framesByCue=dict(Counter(f["cue"] for f in show["frames"])),
        fixtureFrameChecks=len(show["units"]) * FRAMES,
        cellFrameChecks=9600 * FRAMES,
        wireSha256=sha256(b"".join(raw for raw, _ in frames)).hexdigest(),
        frameTiming=observed["frameTiming"],
        pairedComparison=observed["status"],
        issues=observed["issues"],
        **measurements,
    )
    (folder / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="New private evidence directory")
    args = parser.parse_args()
    try:
        args.out.mkdir(parents=True, exist_ok=False)
        summary = rehearse(args.out, render())
        print(json.dumps(summary, indent=2))
        sys.exit(int(summary["pairedComparison"] != "matched" or summary["intervalsOver50ms"] > 0))
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise SystemExit(f"Nightfall gateway rehearsal failed: {exc}") from None
