"""Replay one capture frame per rehearsal cue over real UDP on 127.0.0.1 only.

python scripts/check_rig_loopback.py show.oad rehearsal.json --output loopback.json
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
from pathlib import Path
import socket
import struct
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge
from scripts import console_input

HOST = "127.0.0.1"
ROUTE = bridge.STUDIO_ROUTE


def sample_plan(stream, rehearsal):
    """A fixed patch gives each length-prefixed frame the same stride."""
    size, = struct.unpack(">I", stream.read(4))
    if not 522 <= size <= bridge.STUDIO_MAX_BYTES:
        raise ValueError("Unexpected capture frame size")
    stream.seek(0, 2)
    if stream.tell() != (4 + size) * rehearsal["frames"]:
        raise ValueError("Capture length disagrees with the rehearsal")
    cues = rehearsal["cues"]
    plan = []
    start = 0
    for i, cue in enumerate(cues):
        count = cue["samples"]
        if not isinstance(count, int) or count < 1:
            raise ValueError(f"Cue {i + 1} has no recorded samples")
        tick = start + count // 2
        seconds = tick / rehearsal["hz"]
        end = cues[i + 1]["time"] if i + 1 < len(cues) else rehearsal["duration"]
        if not cue["time"] <= seconds < end:
            raise ValueError(f"Cue {i + 1} samples disagree with its timing")
        plan.append(dict(cue=i + 1, name=cue["name"], frameIndex=tick, time=seconds))
        start += count
    if not plan or start != rehearsal["frames"]:
        raise ValueError("Rehearsal cue samples do not cover the capture")
    return size, plan


def endpoint(stack, art):
    udp = stack.enter_context(socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
        udp.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    udp.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
    udp.bind((HOST, 0))
    udp.settimeout(2)
    encoder = bridge.ArtNetBridge if art else bridge.SacnBridge
    sender = encoder(HOST, port=udp.getsockname()[1], source_ip=HOST)
    stack.callback(sender.close)
    if sender._sock.getsockname()[0] != HOST or (sender.ip, sender.port) != udp.getsockname():
        raise RuntimeError("Both endpoints must be bound to numeric loopback")
    return sender, udp


def receive(sender, udp, levels, index, stopping=False):
    art = isinstance(sender, bridge.ArtNetBridge)
    parse = console_input.artdmx if art else console_input.sacn
    protocol = "ArtDmx" if art else "sACN"
    source = sender._sock.getsockname()
    # Read while Studio sends. Stop writes three hold frames on each protocol
    # then three more packets per universe on sACN with Stream_Terminated.
    for step in range((3 if art else 6) if stopping else 1):
        seen = set()
        sequence = (index + step) % 255 + 1 if art else (index + step) % 256
        while len(seen) < len(levels):
            try:
                data, peer = udp.recvfrom(2048)
            except socket.timeout as exc:
                raise ValueError(f"{protocol} frame {index + step} missing {sorted(levels.keys() - seen)}") from exc
            packet = parse(data)
            if peer != source or not packet:
                raise ValueError(f"Unexpected {protocol} sender or malformed datagram")
            u = packet.universe + int(art)
            if u in seen or u not in levels or packet.sequence != sequence or packet.terminated != (step >= 3):
                raise ValueError(f"{protocol} U{u} invalid address, sequence or termination at frame {index + step}")
            if packet.slots != levels[u]:
                raise ValueError(f"{protocol} U{u} slot mismatch at frame {index + step}")
            seen.add(u)


def verify(stream, rehearsal):
    size, plan = sample_plan(stream, rehearsal)
    count = rehearsal["universes"]
    with ExitStack() as stack:
        art = endpoint(stack, True)
        sacn = endpoint(stack, False)
        workers = stack.enter_context(ThreadPoolExecutor(max_workers=2))
        desk = bridge.StudioDmx(art[0], sacn[0])
        token = desk.request(ROUTE + "/open", "open", b"")["token"]
        for i, sample in enumerate(plan):
            stream.seek((size + 4) * sample["frameIndex"])
            if stream.read(4) != struct.pack(">I", size):
                raise ValueError("Inconsistent capture frame lengths")
            raw = stream.read(size)
            # Compare the received slots directly to the original OAD records,
            # independently of Studio's frame decoder and output acknowledgement.
            levels = dict(struct.iter_unpack(">H512s", raw[8:8 + count * 514]))
            if len(levels) != count or struct.unpack_from(">H", raw, 4)[0] != count:
                raise ValueError("Universe count disagrees with the rehearsal")
            reads = [workers.submit(receive, *pair, levels, i) for pair in (art, sacn)]
            result = desk.request(ROUTE, token, raw)
            if not result["ok"] or result["universes"] != count:
                raise ValueError("Incomplete Studio acknowledgement")
            for read in reads:
                read.result()
        _, dark = bridge.read_dmx_frame(raw, desk.max_universe)
        reads = [workers.submit(receive, *pair, dark, len(plan), True) for pair in (art, sacn)]
        desk.request(ROUTE + "/stop", token, b"")
        for read in reads:
            read.result()
        for _, udp in (art, sacn):
            udp.setblocking(False)
            try:
                udp.recvfrom(2048)
            except BlockingIOError:
                continue
            raise ValueError("Unexpected extra datagram after stop")

    packets = count * len(plan)
    return dict(
        verified=True, name=rehearsal["name"], transport="IPv4 UDP", source=HOST, destination=HOST,
        ports="OS assigned", captureFrames=rehearsal["frames"], hz=rehearsal["hz"],
        selection="Middle recorded frame per cue, zero-based indices", sampledFrames=len(plan),
        universesPerFrame=count, slotsPerUniverse=512, artDmxShowPackets=packets, sacnShowPackets=packets,
        showSlotBytesCompared=2 * packets * 512, slotMismatches=0,
        artDmxStopPackets=3 * count, sacnStopPackets=3 * count, sacnTerminations=3 * count,
        totalDatagrams=2 * packets + 9 * count,
        limitations="Sampled cues only. Local UDP excludes venue networking, gateways, physical fixtures and timing guarantees.",
        samples=plan,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("rehearsal", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with args.capture.open("rb") as source:
        report = verify(source, json.loads(args.rehearsal.read_text(encoding="utf-8-sig")))
    result = json.dumps(report, indent=2)
    if args.output:
        with args.output.open("x", encoding="utf-8") as output:
            output.write(result + "\n")
    print(result)
