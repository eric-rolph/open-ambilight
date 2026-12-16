"""Compare short, paired Studio sender and gateway-side PCAP/PCAPNG excerpts offline.

Requires Node and project dependencies. No live input, replay or equipment commands.
"""

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import json
import math
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]

# Share the exact PCAP/PCAPNG and route validators used by Studio. Only active
# level data crosses the local pipe. No capture text is evaluated as code.
DECODE = r"""
const fs = require('node:fs');
const crypto = require('node:crypto');
const load = require('jiti').createJiti(process.cwd() + '/package.json');
const {readLightingCapture, CAPTURE_BYTES} = load('./src/studio/lightingCapture.ts');
const {parseRoutePlan, multicastAddress} = load('./src/studio/dmxRoutes.ts');
function read(path, limit) {
  const stat = fs.statSync(path);
  if (!stat.isFile() || stat.size > limit) throw Error('Expected a regular file up to ' + limit + ' bytes.');
  const data = fs.readFileSync(path);
  if (data.length !== stat.size) throw Error('File changed during inspection.');
  return data;
}
function hash(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function capture(path) {
  const data = read(path, CAPTURE_BYTES);
  const events = [];
  const scan = readLightingCapture(data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
    (p, ms, slots) => events.push([p.protocol, p.to, p.universe, p.from, p.id, p.sequence,
      p.priority, p.sync, p.forced, ms, Buffer.from(slots).toString('hex')]));
  const {packets, artSync, sacnSync, outOfOrder, invalid, ignored, preview, unsupported} = scan;
  const unresolved = scan.streams.reduce((total, s) => total + s.unresolved, 0);
  const unsyncedArt = artSync ? scan.streams.filter(s => s.protocol === 'artnet' &&
      (s.syncRequests < s.packets - 1 || !s.syncAfterLast)).length : 0;
  return {sha256: hash(data), packets, artSync, sacnSync, outOfOrder, invalid, ignored, unsyncedArt,
    preview, unsupported, unresolved, other: packets - events.length - artSync - sacnSync
      - ignored - invalid - preview - unsupported, events};
}
try {
  const [plan, sender, receiver] = process.argv.slice(1);
  const data = read(plan, 65536);
  const {routes, transport} = parseRoutePlan(new TextDecoder('utf-8', {fatal: true}).decode(data));
  const sacnSenders = new Set(routes.filter(r => r.protocol === 'sacn').map(r => r.ip)).size;
  const ports = [];
  for (const {first, last, start, protocol, ip} of routes) {
    for (let u = first; u <= last; u++) {
      const number = start + u - first;
      ports.push([protocol, ip === 'multicast' ? multicastAddress(number) : ip, number, u]);
    }
  }
  process.stdout.write(JSON.stringify({planSHA256: hash(data), ports, transport, sacnSenders,
    sender: capture(sender), receiver: capture(receiver)}));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
"""


@dataclass(frozen=True)
class Frame:
    source: str
    identity: str
    sequence: int
    priority: int | None
    sync: int
    forced: bool
    ms: float
    levels: bytes


def decode(plan, sender, receiver):
    paths = [str(Path(path).resolve(strict=True)) for path in (plan, sender, receiver)]
    result = subprocess.run(
        ["node", "-e", DECODE, "--", *paths],
        cwd=ROOT,
        text=True,
        encoding="utf-8",
        capture_output=True,
        timeout=60,
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or "Studio could not read these files.")
    return json.loads(result.stdout)


def index(events):
    streams = defaultdict(list)
    for protocol, address, universe, *fields, levels in events:
        streams[(protocol, address, universe)].append(Frame(*fields, bytes.fromhex(levels)))
    return streams


def compare_port(key, studio, expected, observed, transport, gap_limit):
    protocol, address, universe = key
    art = protocol == "artnet"
    issues = Counter()
    times = {}
    if studio is None:
        issues["unplannedRoute"] += 1
    for label, frames in [("sender", expected), ("receiver", observed)]:
        gap = max((b.ms - a.ms for a, b in zip(frames, frames[1:])), default=0)
        times[label] = dict(frames=len(frames), maxGapMs=round(gap, 6))
        if gap > gap_limit:
            issues[label + "Gap"] += 1
        if not frames:
            issues[label + "Absent"] += 1
        if len({(f.source, f.identity) for f in frames}) > 1:
            issues[label + "AmbiguousSource"] += 1
        for frame in frames:
            if len(frame.levels) != 512:
                issues[label + "SlotCount"] += 1
            if art and frame.sequence == 0:
                issues[label + "SequenceDisabled"] += 1
            if transport and frame.source != transport["sourceIp"]:
                issues[label + "Source"] += 1
            if not art:
                if frame.priority != transport.get("sacnPriority", 100):
                    issues[label + "Priority"] += 1
                if frame.sync != transport.get("sacnSync", 0) or frame.forced != bool(frame.sync):
                    issues[label + "Sync"] += 1

    # A reference sequence must identify exactly one event. Never silently
    # re-pair frames across a missing cycle, source restart or competing desk.
    rank = {frame.sequence: i for i, frame in enumerate(expected)}
    if len(expected) < 2:
        issues["insufficientReference"] += 1
    if len(rank) != len(expected):
        issues["ambiguousReference"] += 1
    for a, b in zip(expected, expected[1:]):
        next_sequence = (a.sequence % 255) + 1 if art else (a.sequence + 1) % 256
        if b.sequence != next_sequence:
            issues["referenceDiscontinuity"] += 1

    matched = set()
    last = -1
    compared = 0
    samples = []
    if len(rank) == len(expected):
        for frame in observed:
            seq = frame.sequence
            if seq not in rank:
                issues["unexpected"] += 1
                continue
            if seq in matched:
                issues["duplicate"] += 1
                continue
            matched.add(seq)
            i = rank[seq]
            if i < last:
                issues["reordered"] += 1
            last = max(last, i)
            source = expected[i]
            if (frame.identity, frame.source) != (source.identity, source.source):
                issues["identityChanged"] += 1
            if (frame.priority, frame.sync, frame.forced) != (source.priority, source.sync, source.forced):
                issues["controlChanged"] += 1
            compared += min(len(frame.levels), len(source.levels))
            if frame.levels != source.levels:
                for slot, (a, b) in enumerate(zip(source.levels, frame.levels), 1):
                    if a != b:
                        issues["changedSlots"] += 1
                        if len(samples) < 4:
                            samples.append(dict(sequence=seq, slot=slot, expected=a, observed=b))
        missing = [seq for seq in rank if seq not in matched]
        if missing:
            issues["missing"] += len(missing)
    else:
        missing = []
    return dict(
        protocol=protocol,
        destination=address,
        universe=universe,
        studio=studio,
        **times,
        comparedSlots=compared,
        missingSequences=missing[:16],
        differences=samples,
        issues=dict(issues),
    )


def frame_timing(plan, streams, frame_count):
    """Use sender sequence order only after the per-port continuity checks.

    Duration, span and overlap are computed separately in each capture clock.
    No one-way latency is derived from differences between the clocks.
    """
    if not 2 <= frame_count <= 256:
        return None
    ports = [streams.get(key, []) for key in plan]
    if any(len(port) != frame_count for port in ports):
        return None
    starts, ends = [], []
    for frame in zip(*ports):
        starts.append(min(f.ms for f in frame))
        ends.append(max(f.ms for f in frame))
    spans = [b - a for a, b in zip(starts, ends)]
    gaps = sorted(b - a for a, b in zip(ends, ends[1:]))
    return dict(
        frames=frame_count,
        maxSpanMs=round(max(spans), 6),
        widestFrame=spans.index(max(spans)) + 1,
        overlappingFrames=sum(start < end for start, end in zip(starts[1:], ends)),
        p95CompletionIntervalMs=round(gaps[math.ceil(len(gaps) * 0.95) - 1], 6),
        maxCompletionIntervalMs=round(gaps[-1], 6),
    )


def compare(data, gap_limit=2500.0, frame_count=None, span_limit=None):
    if not math.isfinite(gap_limit) or gap_limit <= 0:
        raise ValueError("Use a positive finite gap limit in milliseconds.")
    if frame_count is not None and not 2 <= frame_count <= 256:
        raise ValueError("Expected frame count must be between 2 and 256.")
    if span_limit is not None and (not math.isfinite(span_limit) or span_limit <= 0):
        raise ValueError("Use a positive finite frame span in milliseconds.")
    plan = {(p, dest, number): studio for p, dest, number, studio in data["ports"]}
    transport = data.get("transport", {})
    captures = {}
    streams = {}
    issues = Counter()
    for name in ("sender", "receiver"):
        capture = data[name]
        streams[name] = index(capture["events"])
        captures[name] = {k: v for k, v in capture.items() if k != "events"}
        for note in ("outOfOrder", "invalid", "ignored", "preview", "unsupported", "unresolved", "other"):
            if capture[note]:
                issues[name + "." + note] += capture[note]
        for pulse, setting in (("artSync", "artSyncPrefix"), ("sacnSync", "sacnSync")):
            if bool(capture[pulse]) != bool(transport.get(setting)):
                issues[name + "." + pulse] += 1
        if transport.get("artSyncPrefix") and capture["unsyncedArt"]:
            issues[name + ".unsyncedArt"] += capture["unsyncedArt"]
    if captures["sender"]["sha256"] == captures["receiver"]["sha256"]:
        issues["identicalEvidence"] += 1
    for pulse in ("artSync", "sacnSync"):
        if captures["sender"][pulse] != captures["receiver"][pulse]:
            issues[pulse + "CountChanged"] += 1
    ports = []
    references = {}
    # A paired capture cannot on its own reveal a common missing edge.
    # An independently supplied count also guards against matching two trims.
    count_specified = frame_count is not None
    if not count_specified:
        frame_count = max(len(streams["sender"].get(key, [])) for key in plan)
    for name, capture in captures.items():
        if transport.get("artSyncPrefix") and capture["artSync"] != frame_count:
            issues[name + ".artSyncCount"] += 1
        if transport.get("sacnSync") and capture["sacnSync"] != frame_count * data["sacnSenders"]:
            issues[name + ".sacnSyncCount"] += 1
    for key in sorted(set(plan) | set(streams["sender"]) | set(streams["receiver"])):
        expected = streams["sender"].get(key, [])
        studio = plan.get(key)
        row = compare_port(key, studio, expected, streams["receiver"].get(key, []), transport, gap_limit)
        if studio is not None:
            if len(expected) != frame_count:
                row["issues"]["referenceCount"] = 1
            reference = references.setdefault(studio, expected)
            if reference is not expected and (
                len(reference) != len(expected)
                or any(a.levels != b.levels for a, b in zip(reference, expected))
            ):
                row["issues"]["mirrorsDisagree"] = 1
        issues.update(row["issues"])
        ports.append(row)
    # Missing or repeated packets make ordinal alignment unreliable. Report
    # the underlying evidence first, never a plausible but incorrect skew.
    timing = {}
    if not issues:
        for name, observed in streams.items():
            stats = frame_timing(plan, observed, frame_count)
            if stats is None:
                issues[name + ".unaligned"] += 1
                continue
            timing[name] = stats
            if span_limit is not None:
                if stats["maxSpanMs"] > span_limit:
                    issues[name + ".frameSpan"] += 1
                if stats["overlappingFrames"]:
                    issues[name + ".frameOverlap"] += stats["overlappingFrames"]
    return dict(
        schema="open-ambilight/gateway-comparison/1",
        frameTiming=timing,
        spanLimitMs=span_limit,
        status="review" if issues else "matched",
        physicalQualification=False,
        planSHA256=data["planSHA256"],
        gapLimitMs=gap_limit,
        captures=captures,
        referenceFrames=frame_count,
        countSpecified=count_specified,
        plannedPorts=len(plan),
        comparedSlots=sum(p["comparedSlots"] for p in ports),
        issues=dict(issues),
        ports=ports,
    )


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("routes", type=Path, help="Studio routes.json for these excerpts")
    cli.add_argument("sender", type=Path, help="Reference sending-side capture")
    cli.add_argument("receiver", type=Path, help="Independent gateway-side capture")
    cli.add_argument("--max-gap-ms", type=float, default=2500.0)
    cli.add_argument(
        "--max-frame-span-ms",
        type=float,
        help="Review interleaved frames and frames whose data packets span more than this",
    )
    cli.add_argument("--frames", type=int, help="Expected Studio frames per planned port in the excerpt")
    cli.add_argument("--out", type=Path, help="Create a new local JSON file instead of printing")
    args = cli.parse_args(argv)
    try:
        report = compare(
            decode(args.routes, args.sender, args.receiver),
            args.max_gap_ms,
            args.frames,
            args.max_frame_span_ms,
        )
        text = json.dumps(report, indent=2, allow_nan=False)
        if args.out:
            with args.out.open("x", encoding="utf-8") as out:
                print(text, file=out)
        else:
            print(text)
        return int(report["status"] != "matched")
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print(f"Gateway comparison failed: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
