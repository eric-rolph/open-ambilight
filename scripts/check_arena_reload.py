"""Independently audit an Arena 7 column edit, native save and native reload.

Supply Source.avc Sent.avc Saved.avc Reloaded.avc in that order. Reads only
local UTF-8 composition XML. Never opens media, executes effects or starts Arena.
Sent is the approved labeling reference. The report contains labels and IDs.
"""

import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


class LimitedTree(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = self.count = 0

    def start(self, tag, attrs):
        self.depth += 1
        self.count += 1
        require(self.depth <= 128 and self.count <= 250000 and len(attrs) <= 256, "XML complexity limit")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)

    def doctype(self, *args):
        raise ValueError("Document types and entities are unsupported.")

    def pi(self, *args):
        raise ValueError("Processing instructions are unsupported.")


def parse(data):
    require(0 < len(data) <= 32 * 1024 * 1024 and b"\0" not in data, "Expected UTF-8 AVC up to 32 MiB")
    data.decode("utf-8-sig")
    root = ET.fromstring(data, parser=ET.XMLParser(encoding="utf-8", target=LimitedTree()))
    require(root.tag == "Composition", "Expected a Resolume composition")
    return root


def index(node, field):
    value = node.get(field, "")
    require(re.fullmatch(r"0|[1-9][0-9]{0,19}", value), f"Invalid {node.tag} {field}")
    return int(value)


def inventory(root):
    version = root.find("versionInfo")
    require(
        version is not None
        and version.get("name") == "Resolume Arena"
        and version.get("majorVersion") == "7",
        "Expected an Arena 7 save",
    )
    layers = root.findall("Layer")
    decks = root.findall("Deck")
    require(
        0 < len(decks) == index(root, "numDecks") and 0 < len(layers) == index(root, "numLayers"),
        "Mismatched deck or layer count",
    )
    require(
        sorted(index(d, "deckIndex") for d in decks) == list(range(len(decks)))
        and sorted(index(layer, "layerIndex") for layer in layers) == list(range(len(layers))),
        "Overlapping deck or layer numbers",
    )
    require(index(root, "currentDeckIndex") < len(decks), "Invalid active deck")
    objects = decks + layers
    for d in decks:
        columns = d.findall("Column")
        clips = d.findall("Clip")
        require(
            0 < len(columns) == index(d, "numColumns")
            and sorted(index(c, "columnIndex") for c in columns) == list(range(len(columns))),
            "Incomplete or ambiguous column numbering",
        )
        addresses = set()
        for clip in clips:
            key = (index(clip, "layerIndex"), index(clip, "columnIndex"))
            require(
                key[0] < len(layers) and key[1] < len(columns) and key not in addresses,
                "Invalid or repeated clip address",
            )
            addresses.add(key)
        for col in columns:
            label(col)
        objects += columns + clips
    ids = {index(x, "uniqueId") for x in objects}
    require(0 not in ids and len(ids) == len(objects), "Duplicate or missing object identity")
    counts = Counter(n.tag for n in root.iter())
    require(
        counts["Deck"] == len(decks)
        and counts["Layer"] == len(layers)
        and counts["Column"] + counts["Clip"] == len(objects) - len(decks) - len(layers),
        "Unexpected nested composition records",
    )
    return dict(
        elements=sum(counts.values()),
        attributes=sum(len(e.attrib) for e in root.iter()),
        layers=counts["Layer"],
        decks=counts["Deck"],
        columns=counts["Column"],
        clipCells=counts["Clip"],
        nonemptyClips=sum(len(c) > 0 for c in root.iter("Clip")),
        videoTracks=counts["VideoTrack"],
        audioTracks=counts["AudioTrack"],
        renderPasses=counts["RenderPass"],
        wirePasses=counts["WireRenderPass"],
        audioEffectChains=counts["AudioEffectChain"],
        settings=sum(n for tag, n in counts.items() if tag.startswith("Param") and tag != "Params"),
    )


def label(col):
    fields = col.findall("Params/Param[@name='Name']")
    require(len(fields) <= 1, "Repeated Name parameter")
    value = col.get("name")
    if fields:
        text = fields[0].get("value")
        require(
            text is not None and fields[0].get("T") == "STRING" and (value is None or text == value),
            "Conflicting column names",
        )
        value = text
    return value


def same(left, right, where="Composition"):
    # Preserve all settings and child order, including unknown nodes. Ignore
    # XML-only formatting differences in attribute order and indentation.
    require(left.tag == right.tag, f"{where}: element changed")
    if left.attrib != right.attrib:
        keys = sorted(k for k in left.attrib.keys() | right.attrib.keys() if left.get(k) != right.get(k))
        raise ValueError(f"{where}: changed attributes {', '.join(keys[:8])}")
    for field in ("text", "tail"):
        a, b = getattr(left, field) or "", getattr(right, field) or ""
        require(
            a == b or (not a.strip() and not b.strip() and (field == "tail" or len(left) > 0)),
            f"{where}: stored text changed",
        )
    require(len(left) == len(right), f"{where}: child count changed")
    for i, (child, other) in enumerate(zip(left, right), 1):
        same(child, other, f"{where}/{child.tag}[{i}]")


def keyed(nodes):
    return {node.get("uniqueId"): node for node in nodes}


def approve_labels(source, sent):
    """Synthesize only the intended column edit and compare the entire document."""
    expected = deepcopy(source)
    returned = keyed(sent.iter("Column"))
    edits = []
    for deck in expected.findall("Deck"):
        for col in deck.findall("Column"):
            uid = col.get("uniqueId")
            require(uid in returned, "Missing sent column ID")
            before, after = label(col), label(returned[uid])
            if before == after:
                continue
            require(after is not None and 0 < len(after.strip()) <= 1024, "Invalid new label")
            empty = len(col) == 0 and before is None
            if empty:
                group = ET.SubElement(col, "Params", name="Params")
                field = ET.SubElement(group, "Param", name="Name", T="STRING")
                col.set("name", after)
            else:
                field = col.find("Params/Param[@name='Name']")
                require(field is not None, "Unsupported original column label")
                if "name" in col.attrib:
                    col.set("name", after)
            field.set("value", after)
            edits.append(
                dict(
                    deck=index(deck, "deckIndex") + 1,
                    column=index(col, "columnIndex") + 1,
                    id=uid,
                    original=before,
                    approved=after,
                    emptyRecord=empty,
                )
            )
    require(edits, "The approved copy has no column renames")
    same(expected, sent, "Sent")
    return sorted(edits, key=lambda e: (e["deck"], e["column"]))


def normalize_save(expected, saved, edits):
    active = index(expected, "currentDeckIndex")
    deck = next(d for d in expected.findall("Deck") if index(d, "deckIndex") == active)
    other = keyed(saved.findall("Deck")).get(deck.get("uniqueId"))
    require(other is not None, "Active deck identity changed")
    columns = keyed(other.findall("Column"))
    eligible = {e["id"] for e in edits if e["emptyRecord"]}
    high = index(deck, "numColumnsWithContent")
    changed = []
    for col in deck.findall("Column"):
        uid = col.get("uniqueId")
        if uid not in eligible:
            continue
        require(uid in columns, "Native save lost column ID")
        high = max(high, index(col, "columnIndex") + 1)
        # Arena promotes the parameter value to the sole label on the
        # current deck. Do not excuse lost labels or arbitrary defaults.
        if "name" not in columns[uid].attrib:
            del col.attrib["name"]
            col.find("Params/Param[@name='Name']").set("default", "Column #")
            changed.append(uid)
    old = index(deck, "numColumnsWithContent")
    new = index(other, "numColumnsWithContent")
    require(new in (old, high), "Unexpected deck content extent")
    deck.set("numColumnsWithContent", str(new))
    return dict(activeDeck=active + 1, normalizedColumnIDs=changed, oldExtent=old, newExtent=new)


POSITION = "Transport/Params/ParamRange[@name='Position']"
PHASE = "PhaseSourceTransportTimeline"


def playhead(node):
    phase = node.find(PHASE)
    value = float(node.get("value", "nan"))
    fraction = float(phase.get("phase", "nan"))
    duration = float(phase.get("defaultMillisecondsDuration", "nan"))
    require(
        0 <= fraction <= 1
        and math.isfinite(duration)
        and duration > 0
        and math.isclose(value, duration * fraction, rel_tol=1e-10, abs_tol=1e-6),
        "Inconsistent position, phase or duration",
    )
    return dict(positionMs=value, phase=fraction)


def native_step(previous, current, stage, edits=None):
    expected = deepcopy(previous)
    normalization = normalize_save(expected, current, edits) if edits else None
    clips = keyed(current.iter("Clip"))
    moved = []
    for c in expected.iter("Clip"):
        uid = c.get("uniqueId")
        require(uid in clips, "Native save lost clip ID")
        before = c.findall(POSITION)
        after = clips[uid].findall(POSITION)
        if len(before) != 1 or len(after) != 1:
            continue
        start, end = before[0], after[0]
        if (
            len(start.findall(PHASE)) != 1
            or len(end.findall(PHASE)) != 1
            or start.get("value") == end.get("value")
        ):
            continue
        old, new = playhead(start), playhead(end)
        moved.append(
            dict(
                clipID=uid,
                layer=index(c, "layerIndex") + 1,
                column=index(c, "columnIndex") + 1,
                before=old,
                after=new,
            )
        )
        start.set("value", end.get("value"))
        start.find(PHASE).set("phase", end.find(PHASE).get("phase"))
    same(expected, current, stage)
    return dict(transportMovements=moved, **({"normalization": normalization} if normalization else {}))


def audit(source, sent, saved, reloaded):
    files = {}
    roots = []
    for name, raw in zip(("source", "sent", "saved", "reloaded"), (source, sent, saved, reloaded)):
        root = parse(raw)
        roots.append(root)
        files[name] = dict(sha256=sha256(raw).hexdigest(), **inventory(root))
    edits = approve_labels(roots[0], roots[1])
    saved_delta = native_step(roots[1], roots[2], "Saved", edits)
    reload_delta = native_step(roots[2], roots[3], "Reloaded")
    return dict(
        schema="open-ambilight/arena-reload/1",
        status="matched",
        files=files,
        version=roots[0].find("versionInfo").attrib,
        renamed=len(edits),
        previouslyEmptyRecords=sum(e["emptyRecord"] for e in edits),
        approvedLabels=edits,
        saveChanges=saved_delta,
        reloadChanges=reload_delta,
        verified="Stored XML, column labels and identities, clip positions, tracks and settings",
        applicationExecutionVerified=False,
        mediaPlaybackVerified=False,
    )


def load(path):
    require(path.is_file() and path.suffix.lower() == ".avc", "Choose a local AVC file")
    with path.open("rb") as f:
        return f.read(32 * 1024 * 1024 + 1)


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("files", type=Path, nargs=4, metavar="AVC")
    cli.add_argument("--out", type=Path, help="Create a new private JSON report")
    args = cli.parse_args(argv)
    try:
        result = audit(*(load(p) for p in args.files))
        payload = json.dumps(result, indent=2, allow_nan=False)
        if args.out:
            with args.out.open("x", encoding="utf-8") as f:
                print(payload, file=f)
        else:
            print(payload)
        return 0
    except (ValueError, ET.ParseError, OSError) as exc:
        print("Arena comparison failed:", exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
