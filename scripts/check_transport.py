"""Sample Nightfall via actual Studio, bridge and console codecs. No network traffic.

python scripts/check_transport.py --output Nightfall-synchronized.json
"""

import argparse
import base64
import json
import socket
import struct
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge
from scripts import console_input
from scripts.check_wire import Clock

SOURCE = "192.0.2.1"
TARGET = "192.0.2.10"
PLAN = {
    "version": 2,
    "transport": {"sourceIp": SOURCE, "artSyncPrefix": 24, "sacnPriority": 120, "sacnSync": 63999},
    "routes": [
        {"protocol": "artnet", "ip": TARGET, "first": 1, "last": 101, "start": 0},
        {"protocol": "sacn", "ip": "multicast", "first": 1, "last": 101, "start": 1},
    ],
}
ART_SYNC = ("192.0.2.255", 6454)
SACN_SYNC = ("239.255.249.255", 5568)
DISCOVERY = ("239.255.250.214", 5568)


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Wire:
    def __init__(self, packets):
        self.packets = packets
        self.broadcast = self.closed = False
        self.source = None
        self.blocking = True

    def bind(self, endpoint):
        self.source = endpoint[0]

    def setsockopt(self, level, key, value):
        if (level, key) == (socket.SOL_SOCKET, socket.SO_BROADCAST):
            self.broadcast = bool(value)
        if (level, key) == (socket.IPPROTO_IP, socket.IP_MULTICAST_IF):
            require(value == socket.inet_aton(SOURCE), "Wrong multicast interface.")

    def setblocking(self, blocking):
        self.blocking = blocking

    def sendto(self, data, dest):
        require(not self.closed and not self.blocking and self.source == SOURCE, "Invalid UDP socket setup.")
        require(self.broadcast == (dest == ART_SYNC), "Broadcast outside ArtSync.")
        self.packets.append((bytes(data), dest))
        return len(data)

    def close(self):
        self.closed = True


def ts(folder, task):
    subprocess.run(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/checkTransport.ts", task, str(folder)],
        cwd=ROOT,
        check=True,
        timeout=480 if task == "full" else 90,
    )


def channels(encoded):
    require(struct.unpack_from(">4sHH", encoded) == (b"OAD2", 101, 0), "Unexpected Studio frame.")
    records = dict(struct.iter_unpack(">H512s", encoded[8 : 8 + 101 * 514]))
    require(set(records) == set(range(1, 102)), "Unexpected frame inventory.")
    return records


def snapshot(raw):
    count = int.from_bytes(raw[8:10], "big")
    entries = list(struct.iter_unpack(">HHH512s", raw[10:]))
    require(
        len(entries) == count and all(n == 512 and age < 2500 for _, age, n, _ in entries),
        "Invalid console snapshot.",
    )
    return {u: slots for u, _, _, slots in entries}


def frame(wire, expected, previous, art, sacn, row, capture=True):
    advertised = len(wire) == 205
    require(len(wire) == 204 + int(advertised) and (row or advertised), "Expected synchronized batches.")
    if advertised:
        raw, dest = wire[-1]
        require(
            dest == DISCOVERY and struct.unpack(">102H", raw[120:]) == (*range(1, 102), 63999),
            "Missing or invalid universe discovery list.",
        )
    for i in range(101):
        (a, ad), (s, sd) = wire[2 * i : 2 * i + 2]
        require(ad == (TARGET, 6454) and sd == (f"239.255.0.{i + 1}", 5568), "Incorrect route.")
        require(s[108:111] == bytes([120, 249, 255]), "Missing selected priority or synchronization address.")
        art.receive(a, SOURCE)
        sacn.receive(s, SOURCE)
    (pulse, dest), (latch, group) = wire[202:204]
    require(dest == ART_SYNC and group == SACN_SYNC, "Wrong synchronization addresses.")
    require(
        console_input.sync_packet(pulse, True) == (b"", 0, 0)
        and console_input.sync_packet(latch, False) == (wire[1][0][22:38], 63999, row % 256),
        "Incorrect ArtSync or E1.31 synchronization PDU.",
    )
    if previous:
        # A pulse on a different group, a stale packet or a different CID
        # must never publish a partial frame.
        art.receive(pulse, "192.0.2.5")
        sacn.receive(latch[:45] + bytes.fromhex("12340000"), SOURCE)
        sacn.receive(latch[:22] + bytes(16) + latch[38:], SOURCE)
        sacn.receive(latch[:44] + bytes([(row - 1) & 255]) + latch[45:], SOURCE)
        require(
            snapshot(art.snapshot()) == previous and snapshot(sacn.snapshot()) == previous,
            "Pending universes changed before their matching synchronization packets.",
        )
    art.receive(pulse, SOURCE)
    if previous:
        require(snapshot(sacn.snapshot()) == previous, "sACN advanced before its own pulse.")
    sacn.receive(latch, SOURCE)
    a, b = art.snapshot(), sacn.snapshot()
    require(snapshot(a) == expected and snapshot(b) == expected, "Returned slots differ from player output.")
    if capture:
        return {"art": base64.b64encode(a).decode(), "sacn": base64.b64encode(b).decode()}


def stop(wire, dark, art, sacn):
    arts = sacs = pulses = terms = withdrawals = 0
    for raw, dest in wire:
        if dest == DISCOVERY:
            require(len(raw) == 120, "Multicast discovery still advertises active streams.")
            withdrawals += 1
        elif dest == ART_SYNC:
            art.receive(raw, SOURCE)
            require(snapshot(art.snapshot()) == dark, "Wrong Art-Net blackout levels or held targets.")
            pulses += 1
        elif dest == (TARGET, 6454):
            u = int.from_bytes(raw[14:16], "little") + 1
            require(u == arts % 101 + 1 and raw[18:] == dark[u], "Missing or incorrect ArtDmx release.")
            art.receive(raw, SOURCE)
            arts += 1
        else:
            require(raw[109:111] == bytes(2), "sACN stop should not wait for synchronization.")
            u = int.from_bytes(raw[113:115], "big")
            require(raw[126:] == dark[u] and dest == (f"239.255.0.{u}", 5568), "Unverified sACN release.")
            sacn.receive(raw, SOURCE)
            if raw[112] & 64:
                require(u == terms % 101 + 1 and sacs == 303, "Missing or early stream termination.")
                terms += 1
            else:
                require(u == sacs % 101 + 1, "Missing universe in sACN release.")
                sacs += 1
                if sacs % 101 == 0:
                    require(snapshot(sacn.snapshot()) == dark, "Wrong sACN blackout levels or held targets.")
    require(
        (arts, sacs, pulses, terms, withdrawals) == (303, 303, 3, 303, 1) and not snapshot(sacn.snapshot()),
        "Incomplete release, pulse or stream termination.",
    )
    return {"artDmx": arts, "artSync": pulses, "sacn": sacs, "terminations": terms}


def records(folder, samples, full):
    if not full:
        for row in samples["rows"]:
            yield row["ms"], base64.b64decode(row["data"])
        return
    with (folder / "frames.oad").open("rb") as stream:
        for index in range(samples["frames"]):
            data = stream.read(samples["bytes"])
            require(len(data) == samples["bytes"], "Missing full-frame sample.")
            yield index * 25, data
        require(not stream.read(1), "Unexpected trailing player data.")


def rehearse_loss(folder, samples, full):
    """Separate CIDs, unequal priorities, one missing branch and two clock domains."""
    clock = Clock()
    primary, backup = SOURCE, "192.0.2.2"
    console = console_input.MergeConsole("sacn", [primary, backup], synchronize=True)
    senders = {peer: bridge.SacnBridge(priority=priority, synchronization=63999)
               for peer, priority in [(primary, 120), (backup, 90)]}
    require(senders[primary]._cid != senders[backup]._cid, "Duplicate sender identity.")
    with closing(records(folder, samples, full)) as data:
        frames = [channels(next(data)[1]) for _ in range(4)]
    a, b, c, d = frames
    # Make the sender observable even if a fixture happens to be dark or stationary.
    alt = {u: bytes(x ^ 1 for x in levels) for u, levels in c.items()}
    odd = {u for u in a if u % 2}
    mixed = {u: (alt if u in odd else b)[u] for u in a}
    packets = checks = 0

    def check(expected, reason):
        nonlocal checks
        require(snapshot(console.snapshot()) == expected, reason)
        checks += 1

    def send(peer, frame, *, subset=None, pulse=True, terminate=False):
        nonlocal packets
        stream = senders[peer]
        def deliver(packet, _):
            nonlocal packets
            packets += 1
            console.receive(packet, peer)
        # SacnBridge has no target and no socket. Feed its encoded wire bytes directly.
        stream._send = deliver
        for u, levels in frame.items():
            if subset is None or u in subset:
                stream.send_universe(u, levels, terminate)
        if pulse:
            stream.synchronize()

    with patch.object(console_input, "time", clock):
        send(primary, a)
        send(backup, a)
        check(a, "Mirrored initial frame changed.")
        clock.sleep(.025)
        send(primary, b, pulse=False)
        send(backup, alt)
        check(a, "Backup sync released the primary.")
        send(primary, {})
        check(b, "Primary sync failed.")
        clock.sleep(1.25)
        send(primary, b, subset=set(a) - odd)
        send(backup, alt)
        clock.sleep(1.249)
        check(b, "Primary expired early.")
        clock.sleep(.002)
        check(mixed, "Partial universe loss incorrectly changed unaffected branches.")
        send(backup, alt)
        clock.sleep(1.25)
        check(alt, "Backup failed after total primary loss.")
        send(primary, d)
        check(d, "Primary did not regain priority.")
        send(primary, d, terminate=True, pulse=False)
        check(alt, "Termination failed to relinquish primary.")
        clock.sleep(2.501)
        check({}, "Loss of both sources retained stale channels.")
    return dict(verified=True, universeChecks=checks, simulatedPackets=packets,
                priorities=[120, 90], partialLossUniverses=len(odd), totalLossUniverses=len(a),
                lastPrimaryMs=2499, firstBackupMs=2501, explicitTermination=True,
                isolatedSync=True, primaryReturn=True, bothExpired=True,
                scope="In-memory receiver arbitration. No automatic sender failover.")


def verify(folder, full=False):
    routefile = folder / "routes.json"
    routefile.write_text(json.dumps(PLAN), encoding="utf8")
    ts(folder, "full" if full else "encode")
    samples = json.loads((folder / "samples.json").read_text("utf8"))
    wire, pairs = [], []
    clock = Clock()

    def fake(family, kind):
        require(family == socket.AF_INET and kind == socket.SOCK_DGRAM, "Unexpected socket request.")
        return Wire(wire)

    api = bridge.STUDIO_ROUTE
    with (
        patch.object(socket, "socket", fake),
        patch.object(bridge, "time", clock),
        patch.object(console_input, "time", clock),
        closing(bridge.StudioRoutes.from_file(routefile)) as routes,
    ):
        desk = bridge.StudioDmx(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)
        opening = desk.request(api + "/open", "open", b"")
        token = opening.pop("token")
        require(opening["routePlan"] == samples["plan"] and not wire, "Route agreement failed.")
        art = console_input.MergeConsole("artnet", [SOURCE], synchronize=True)
        sacn = console_input.MergeConsole("sacn", [SOURCE], synchronize=True)
        previous = None
        captures = {row["ms"] for row in samples["rows"]}
        last_discovery = None
        frames = announcements = 0
        for i, (ms, encoded) in enumerate(records(folder, samples, full)):
            expected = channels(encoded)
            clock.sleep(0.025)
            desk.request(api, token, encoded)
            if len(wire) == 205:
                if last_discovery is not None:
                    require(400 <= i-last_discovery <= 401, "Unexpected discovery cadence.")
                last_discovery = i
                announcements += 1
            require(last_discovery is not None and i-last_discovery <= 400, "Missing discovery packet.")
            pair = frame(wire, expected, previous, art, sacn, i, capture=ms in captures)
            if pair:
                pairs.append({"ms": ms, **pair})
            frames += 1
            previous = expected
            wire.clear()
        desk.request(api + "/stop", token, b"")
        dark = (folder/"dark.oad").read_bytes() if full else base64.b64decode(samples["rows"][-1]["dark"])
        shutdown = stop(wire, channels(dark), art, sacn)
        clock.sleep(4.5)
        require(not snapshot(art.snapshot()), "Art-Net did not expire.")
    (folder / "snapshots.json").write_text(
        json.dumps({"handshake": opening, "pairs": pairs, "full": full}), encoding="utf8"
    )
    ts(folder, "verify")
    decoded = json.loads((folder / "decoded.json").read_text("utf8"))
    return {
        "verified": True,
        "show": "Nightfall Touring Extended · Red Rocks",
        "fixtures": samples["fixtures"],
        "slots": samples["slots"],
        "universes": 101,
        "routePlan": PLAN,
        "cues": len(pairs),
        "playerSamples": [{"timeMs": row["ms"], "name": row["name"]} for row in samples["rows"]],
        "frames": frames,
        "levelPacketsPerFrame": 202,
        "universeAnnouncements": announcements,
        "artSync": frames,
        "sacnSync": frames,
        "slotBytesCompared": frames * 202 * 512,
        "slotMismatches": 0,
        "redundancy": rehearse_loss(folder, samples, full),
        "heldUntilSync": frames - 1,
        "stop": shutdown,
        "console": decoded,
        "transport": "In-memory ArtDmx and multicast sACN, simulated clock, no network traffic",
        "sampling": "Entire timeline at 40 Hz" if full else "One sample per cue",
        "limitations": "Simulated clock. Excludes wall-clock timing, real networks, gateways and fixtures.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="New JSON file, otherwise print the report.")
    parser.add_argument("--full", action="store_true", help="Check every 25 ms frame, using temporary disk space.")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        data = json.dumps(verify(Path(tmp), args.full), indent=2)
    if args.output:
        with args.output.open("x", encoding="utf8") as out:
            out.write(data + "\n")
    else:
        print(data)
