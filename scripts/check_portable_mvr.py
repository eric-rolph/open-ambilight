"""Test the complete Nightfall exchange with independent readers and a scene writer.

Install local test dependencies pymvr==1.0.7 and pygdtf==1.4.5.
Uses only generated demonstration data unless --returned is given a matching
Nightfall MVR exported by another application. No writes or device access.
"""
import argparse
from pathlib import Path
from io import BytesIO
import json
import math
import subprocess
from xml.etree import ElementTree
from zipfile import ZipFile, ZIP_DEFLATED

from cross_read_mvr import fixtures, pymvr, read, ROOT

SCENE = "GeneralSceneDescription.xml"


def profile_channels(raw, mode):
    """Independent reader for the single-break, uninstanced Nightfall planning files.

    Reject new/unrecognized fields rather than silently dropping them from this test.
    """
    with ZipFile(BytesIO(raw)) as archive:
        fixture = ElementTree.fromstring(archive.read("description.xml")).find("FixtureType")
    selected, = [m for m in fixture.findall("DMXModes/DMXMode") if m.get("Name") == mode]
    units = {a.get("Name"): a.get("PhysicalUnit") for a in
             fixture.findall("AttributeDefinitions/Attributes/Attribute")}

    def fields(node, allowed):
        out = {}
        for name, value in node.attrib.items():
            if name not in allowed.split():
                raise ValueError(f"Unexamined {node.tag} field {name}")
            key = {"DMXFrom": "dmxFrom", "Default": "defaultValue"}.get(name, name[0].lower() + name[1:])
            out[key] = float(value) if name in ("PhysicalFrom", "PhysicalTo") else value.strip()
        if units.get(out.get("attribute")):
            out["physicalUnit"] = units[out["attribute"]]
        return out

    def bounds(rows, end, width):
        # Planning profiles express set and function starts at full resolution.
        starts = [r["dmxFrom"].split("/") for r in rows]
        if any(int(w) != width for _, w in starts):
            raise ValueError("Unexpected DMX resolution")
        values = [int(v) for v, _ in starts] + [end + 1]
        if any(a < 0 or a >= b for a, b in zip(values, values[1:])):
            raise ValueError("Invalid DMX range")
        return [{"from": a, "to": b - 1} for a, b in zip(values, values[1:])]

    channels, intervals = [], []
    for node in selected.findall("DMXChannels/DMXChannel"):
        if node.get("DMXBreak") != "1":
            raise ValueError("Unexpected planning break")
        offsets = [int(s) for s in node.attrib.pop("Offset").split(",")]
        del node.attrib["DMXBreak"]
        logical, = node
        lane = fields(node, "Geometry InitialFunction")
        lane.update(fields(logical, "Attribute Snap Master"))
        groups = {}
        functions = []
        for fn in logical:
            row = fields(fn, "Attribute Name Default OriginalAttribute DMXFrom PhysicalFrom PhysicalTo "
                             "ModeMaster ModeFrom ModeTo Wheel")
            row["sets"] = [fields(s, "Name DMXFrom WheelSlotIndex PhysicalFrom PhysicalTo") for s in fn]
            functions.append(row)
            groups.setdefault((fn.get("ModeMaster"), fn.get("ModeFrom"), fn.get("ModeTo")), []).append(row)
        width = len(offsets)
        for group in groups.values():
            for fn, interval in zip(group, bounds(group, 256**width - 1, width)):
                intervals.append([interval, *bounds(fn["sets"], interval["to"], width)])
        channels.append(dict(**lane, instance="", offsets=offsets, functions=functions))
    wheels = [dict(**fields(w, "Name"), slots=[fields(s, "Name") for s in w])
              for w in fixture.findall("Wheels/Wheel")]
    return dict(channels=channels, wheels=wheels, intervals=intervals)


def compare_channels(raw, result):
    """Match every Studio fixture to its independently decoded mode by UUID."""
    assignments = dict(result["assignments"])
    if len(assignments) != len(result["assignments"]) or len(assignments) != 400:
        raise ValueError("Missing or duplicated channel verification record")
    cache = {}
    total = dict(slotBytes=0, functions=0, sets=0, conditionalFunctions=0)
    with ZipFile(BytesIO(raw)) as archive:
        for lamp in ElementTree.fromstring(archive.read(SCENE)).iter("Fixture"):
            uuid = lamp.get("uuid").lower()
            path, mode = lamp.findtext("GDTFSpec"), lamp.findtext("GDTFMode")
            if not path.lower().endswith(".gdtf"):
                path += ".gdtf"
            if (path, mode) not in cache:
                cache[path, mode] = profile_channels(archive.read(path), mode)
            expected = cache[path, mode]
            actual = result["profiles"][assignments.pop(uuid)]
            for field in expected:
                if actual[field] != expected[field]:
                    raise ValueError(f"Studio {field} differ for fixture {uuid}")
            for ch in actual["channels"]:
                total["slotBytes"] += len(ch["offsets"])
                total["functions"] += len(ch["functions"])
                total["sets"] += sum(len(f["sets"]) for f in ch["functions"])
                total["conditionalFunctions"] += sum("modeMaster" in f for f in ch["functions"])
    if assignments:
        raise ValueError("Unmatched Studio fixture")
    return total


def negative_controls(raw, result):
    """Width, addresses, UUIDs and file count still match in both bad reads."""
    lanes = [c for p in result["profiles"] for c in p["channels"]]
    pair = next(c for c in lanes if len(c["offsets"]) == 2)
    gate = next(fn for c in lanes for fn in c["functions"] if "modeMaster" in fn)
    for row, field, replacement in [(pair, "offsets", pair["offsets"][::-1]),
                                    (gate, "modeTo", "255/1" if gate["modeTo"] != "255/1" else "0/1")]:
        original = row[field]
        row[field] = replacement
        try:
            compare_channels(raw, result)
        except ValueError as error:
            if not str(error).startswith("Studio channels differ"):
                raise
        else:
            raise ValueError(f"Channel comparison missed a changed {field}")
        finally:
            row[field] = original


def studio(action, variant, data=b""):
    return subprocess.check_output(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/check_portable_mvr.ts", action, variant],
        input=data, cwd=ROOT, timeout=90)


def repack_profile(raw):
    # Recreate the GDTF with a different ZIP implementation and reversed
    # directory order. All actual members must remain byte-identical.
    out = BytesIO()
    with ZipFile(BytesIO(raw)) as source:
        with ZipFile(out, "w", ZIP_DEFLATED) as revised:
            for path in reversed(source.namelist()):
                revised.writestr(path, source.read(path))
        with ZipFile(out) as check:
            if out.getvalue() == raw or any(source.read(p) != check.read(p) for p in source.namelist()):
                raise ValueError("Expected only GDTF container edits")
    return out.getvalue()


def move_first(raw, repack=False):
    # Round trip the entire scene through pymvr, deliberately omitting private
    # Studio metadata. Preserve the embedded GLBs and fixture archives.
    doc = pymvr.GeneralSceneDescription(BytesIO(raw))
    lamps = [f for layer in doc.scene.layers.layers for f in fixtures(layer.child_list)]
    lamps[0].matrix.matrix[3][0] += 250
    writer = pymvr.GeneralSceneDescriptionWriter()
    writer.serialize_scene(doc.scene)
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as revised, ZipFile(BytesIO(raw)) as source:
        revised.writestr(SCENE, ElementTree.tostring(writer.xml_root, encoding="utf-8", xml_declaration=True))
        for path in source.namelist():
            if path != SCENE:
                item = source.read(path)
                revised.writestr(path, repack_profile(item) if repack and path.endswith(".gdtf") else item)
    return out.getvalue()


def check(variant, universes, slots, repack=False):
    header, data = studio("send", variant).split(b"\n", 1)
    source = json.loads(header)
    expected = {(key, 0): (u, c, size) for key, u, c, size, *_ in source["records"]}
    if len(expected) != 400 or len({r[0] for r in expected.values()}) != universes or sum(
            r[2] for r in expected.values()) != slots:
        raise ValueError("Unexpected demonstration rig")
    original, placements, profiles = read(data)
    if original != expected or profiles != 7:
        raise ValueError("Independent reading of patch disagrees with original")
    revised = move_first(data, repack)
    after, moved, count = read(revised)
    if after != expected or count != profiles:
        raise ValueError("Writer changed the patch")
    returned = json.loads(studio("repacked" if repack else "return", variant, revised))
    verified = compare_channels(data, returned)
    negative_controls(data, returned)
    if verified["slotBytes"] != slots:
        raise ValueError("Channel inspection missed part of the patch")
    rows = {row[0]: row[1:] for row in returned["records"]}
    if len(rows) != 400 or returned["scenery"] != source["scenery"]:
        raise ValueError("Returned fixture or scenic inventory differs")
    for i, (key, u, c, size, *xyz) in enumerate(source["records"]):
        if rows[key][:3] != [u, c, size]:
            raise ValueError("Returned UUID, address or width differs")
        for axis, mm in enumerate(xyz):
            edited = mm + (250 if not i and not axis else 0)
            for actual, target in ((placements[key][3][axis], mm), (moved[key][3][axis], edited),
                                   (rows[key][3 + axis], edited)):
                if not math.isclose(actual, target, abs_tol=1e-6, rel_tol=0):
                    raise ValueError("Fixture origin shifted during exchange")
    return dict(mode=variant, fixtures=len(rows), profiles=profiles, repacked=repack, universes=universes, slots=slots,
                scenery=returned["scenery"], movedMm=250, checked=verified,
                detected=["swappedByteOrder", "changedModeLimit"], unexpectedChanges=0)


def returned_plot(path, variant):
    source = studio("send", variant).split(b"\n", 1)[1]
    returned = path.read_bytes()
    if read(source)[0] != read(returned)[0]:
        raise ValueError("Returned fixture IDs, addresses or footprints differ")
    result = json.loads(studio("channels", variant, returned))
    return dict(mode=variant, fixtures=len(result["assignments"]), checked=compare_channels(source, result),
                scope="External MVR vs Nightfall fixture declarations and patch", unexpectedChanges=0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--returned", type=Path)
    parser.add_argument("--variant", choices=["extended", "compact"], default="extended")
    args = parser.parse_args()
    if args.returned:
        print(json.dumps(returned_plot(args.returned, args.variant)))
        raise SystemExit(0)
    for setup in [("extended", 101, 40440), ("compact", 93, 37344)]:
        print(json.dumps(check(*setup)))
        print(json.dumps(check(*setup, repack=True)))
