"""Audit a trusted Nightfall portable MVR and its Spotlight return.

python scripts/check_spotlight_return.py "Nightfall - Touring.mvr" "Nightfall - Spotlight.mvr"
Tested with numpy 2.2.6, scipy 1.17.1 and trimesh 5.2.2. No Studio imports or file writes.
Without --expected-offset-mm every fixture must be stationary. For a controlled
move, specify the exact signed X Y Z displacement expected for every fixture.
The tolerance is unchanged and scenery must always stay fixed.
This deliberately checks one direct GLB per scenic object and single-break fixtures.
Winding changes fail by default. Pass --allow-double-sided-flips to accept a complete
reversal on a mesh only when every returned primitive explicitly renders both sides.
World tolerance is 0.001 mm for positions and 1e-6 per basis component. XML label
changes are reported separately. Materials and shading are outside this check.
"""
import argparse
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
import re
import struct
from uuid import UUID
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import numpy as np
from scipy.spatial import cKDTree
import trimesh

SCENE = "GeneralSceneDescription.xml"
MM = 0.001
AXIS = 1e-6


def require(ok, message):
    if not ok:
        raise ValueError(message)


def frame(node):
    """MVR basis U,V,W and origin in mm, applied to row vectors."""
    out = np.eye(4)
    fields = node.findall("Matrix")
    require(len(fields) <= 1 and node.find("ChildPosition") is None, "Unsupported mount")
    if fields:
        text = (fields[0].text or "").strip()
        require(re.fullmatch(r"(\{[^{}]+\}\s*){4}", text), "Invalid matrix")
        triples = [[float(x) for x in t.split(",")] for t in re.findall(r"\{([^{}]+)\}", text)]
        require(all(len(t) == 3 for t in triples), "Expected four triples")
        out[:, :3] = triples
        require(np.isfinite(out).all() and np.linalg.det(out) != 0, "Invalid basis")
    return out


def read_scene(archive, original_ids=()):
    names = archive.namelist()
    require(len(names) == len(set(n.casefold() for n in names)), "Duplicate archive name")
    require(sum(e.file_size for e in archive.infolist()) <= 192 * 1024**2, "Archive too large")
    xml = archive.read(SCENE)
    require(len(xml) <= 32 * 1024**2 and b"<!DOCTYPE" not in xml.upper(), "Unexpected scene XML")
    root = ET.fromstring(xml)
    fixtures, objects, seen = {}, {}, set()

    def visit(node, parent, group=None, depth=0):
        require(depth <= 64, "Too many nested groups")
        uid = str(UUID(node.attrib["uuid"]))
        require(uid not in seen, "Duplicate UUID " + uid)
        seen.add(uid)
        world = frame(node) @ parent
        if node.tag == "Fixture":
            fixtures[uid] = (node, world)
        if node.tag == "SceneObject":
            # Spotlight puts the source UUID on the parent and bakes the object
            # transform into the returned vertices. Never match by traversal order.
            key = group if group in original_ids else uid
            require(key not in objects, "Multiple meshes claim " + key)
            parts = node.findall("Geometries/*")
            require(len(parts) == 1 and parts[0].tag == "Geometry3D", "Expected one GLB on " + key)
            objects[key] = (node, frame(parts[0]) @ world, parts[0].attrib["fileName"])
        for child in node.findall("ChildList/*"):
            visit(child, world, uid if node.tag == "GroupObject" else None, depth + 1)

    for layer in root.findall("Scene/Layers/Layer"):
        visit(layer, np.eye(4))
    require(len(root.findall(".//Fixture")) == len(fixtures) == 400, "Expected 400 placed fixtures")
    require(len(root.findall(".//SceneObject")) == len(objects) == 21, "Expected 21 placed objects")
    return fixtures, objects


def patch(node):
    rows = node.findall("Addresses/Address")
    require(len(rows) == 1 and rows[0].get("break", "0") == "0", "Expected a single DMX break")
    text = rows[0].text.strip()
    if "." in text:
        u, c = map(int, text.split("."))
    else:
        n, slot = divmod(int(text) - 1, 512)
        u, c = n + 1, slot + 1
    require(1 <= u <= 32768 and 1 <= c <= 512, "Invalid DMX address")
    return u, c


def fixture_check(source, target, before, after, offset=(0., 0., 0.)):
    require(before.keys() == after.keys(), "Fixture UUIDs changed")
    profiles = {}
    loss = Counter()
    starts = set()
    offset = np.asarray(offset, dtype=float)
    require(offset.shape == (3,) and np.isfinite(offset).all(), "Expected three finite offsets in mm")
    drift = axes = residual = 0.0
    outside = 0
    for uid, (lamp, original) in before.items():
        other, returned = after[uid]
        require(lamp.get("name") == other.get("name"), "Name mismatch " + uid)
        require(patch(lamp) == patch(other), "Address mismatch " + uid)
        starts.add(patch(lamp))
        displacement = returned[3, :3] - original[3, :3]
        drift = max(drift, float(np.linalg.norm(displacement)))
        error = float(np.linalg.norm(displacement - offset))
        residual = max(residual, error)
        outside += int(error > MM)
        axes = max(axes, float(np.max(np.abs(original[:3] - returned[:3]))))
        for label in ("FixtureID", "FixtureIDNumeric", "UnitNumber", "Function", "GDTFSpec"):
            if lamp.findtext(label) != other.findtext(label):
                loss[label] += 1
        mode = lamp.findtext("GDTFMode")
        require(mode and mode == other.findtext("GDTFMode"), "Mode mismatch " + uid)
        a, b = (n.findtext("GDTFSpec").strip() for n in (lamp, other))
        if a not in profiles:
            require(source.read(a) == target.read(b), "Different profile bytes " + uid)
            profiles[a] = b
        require(profiles[a] == b, "Inconsistent profile links " + uid)
    require(len(profiles) == len(set(profiles.values())) == 7, "Expected seven distinct profiles")
    require(len(starts) == len(before), "Duplicate DMX starts")
    return dict(fixtures=len(before), profilesByteIdentical=len(profiles), startsUnchanged=len(starts),
                universes=len({u for u, _ in starts}), maxFixtureShiftMm=drift,
                expectedFixtureOffsetMm=offset.tolist(), maxFixtureErrorMm=residual,
                fixturesOutsideTolerance=outside, maxBasisComponentChange=axes, changedXmlFields=dict(loss))


def mesh(archive, item):
    node, world, name = item
    require(name.lower().endswith(".glb") and archive.getinfo(name).file_size <= 12 * 1024**2,
            "Expected a self-contained GLB up to 12 MiB")
    data = archive.read(name)
    magic, version, size, length, tag = struct.unpack_from("<4sIII4s", data)
    require((magic, version, size, tag) == (b"glTF", 2, len(data), b"JSON"), "Unexpected GLB")
    doc = json.loads(data[20:20+length])
    require(not doc.get("images") and not any("uri" in x for x in doc["buffers"]),
            "Only embedded buffers without image references supported")
    primitives = [p for m in doc["meshes"] for p in m["primitives"]]
    require(primitives and all(p.get("mode", 4) == 4 for p in primitives), "Expected triangle meshes")
    double = all("material" in p and doc["materials"][p["material"]].get("doubleSided") is True
                 for p in primitives)
    model = trimesh.load_scene(BytesIO(data), file_type="glb", process=False, allow_remote=False).to_mesh()
    # glTF uses metres, +Y up. MVR uses millimetres, +Z up and +Y upstage.
    points = model.vertices[:, [0, 2, 1]] * [1000, -1000, 1000]
    world_xyz = points @ world[:3, :3] + world[3, :3]
    require(len(model.faces) > 0 and np.isfinite(world_xyz).all(), "Invalid geometry " + name)
    vertices, inverse = np.unique(world_xyz, axis=0, return_inverse=True)
    faces = inverse.reshape(-1)[model.faces]
    if np.linalg.det(world[:3, :3]) < 0:
        faces = faces[:, ::-1]
    return len(points), vertices, faces, double


def oriented(triangle):
    # Canonicalize cyclic permutations but preserve handedness and multiplicity.
    a, b, c = triangle
    return min((a, b, c), (b, c, a), (c, a, b))


def compare_meshes(source, target, uid, before, after):
    raw_a, a, faces_a, _ = mesh(source, before)
    raw_b, b, faces_b, double = mesh(target, after)
    dist, to_a = cKDTree(a).query(b)
    back, to_b = cKDTree(b).query(a)
    same = len(a) == len(b) and np.array_equal(to_b[to_a], np.arange(len(b)))
    left = Counter(map(oriented, faces_a))
    right = Counter(map(oriented, to_a[faces_b]))
    unchanged = sum((left & right).values())
    reversed_only = Counter({oriented(t[::-1]): n for t, n in (right - left).items()})
    flipped = sum(((left - right) & reversed_only).values())
    bounds = np.stack((a.min(axis=0), a.max(axis=0))) - np.stack((b.min(axis=0), b.max(axis=0)))
    return dict(uuid=uid, name=before[0].get("name"), returnedName=after[0].get("name"),
                parentIdentity=after[0].get("uuid").lower() != uid,
                rawVertices=[raw_a, raw_b], uniquePoints=[len(a), len(b)], reciprocalPairing=bool(same),
                maxPointDriftMm=float(max(dist.max(), back.max())), maxBoundsDriftMm=float(abs(bounds).max()),
                triangles=[len(faces_a), len(faces_b)], sameWinding=unchanged, reversedWinding=flipped,
                doubleSidedReturn=double, lostTriangles=len(faces_a)-unchanged-flipped,
                newTriangles=len(faces_b)-unchanged-flipped)


def check(first, second, allow_flips=False, offset=(0., 0., 0.)):
    with ZipFile(first) as source, ZipFile(second) as target:
        lamps, objects = read_scene(source)
        returned, models = read_scene(target, objects)
        require(objects.keys() == models.keys(), "Scenic UUIDs changed")
        report = fixture_check(source, target, lamps, returned, offset)
        rows = [compare_meshes(source, target, key, item, models[key]) for key, item in objects.items()]
    report.update(objects=len(rows), parentIdentities=sum(r["parentIdentity"] for r in rows),
                  scenicNamesChanged=sum(r["name"] != r["returnedName"] for r in rows),
                  maxPointDriftMm=max(r["maxPointDriftMm"] for r in rows),
                  maxBoundsDriftMm=max(r["maxBoundsDriftMm"] for r in rows),
                  lostTriangles=sum(r["lostTriangles"] for r in rows),
                  newTriangles=sum(r["newTriangles"] for r in rows),
                  reversedWinding=sum(r["reversedWinding"] for r in rows),
                  doubleSidedReturns=sum(r["doubleSidedReturn"] for r in rows),
                  allowDoubleSidedFlips=allow_flips)
    for field in ("rawVertices", "uniquePoints", "triangles"):
        report[field] = [sum(r[field][i] for r in rows) for i in (0, 1)]
    report["geometryWithinTolerance"] = all(
        r["reciprocalPairing"] and r["maxPointDriftMm"] <= MM and not r["lostTriangles"]
        and not r["newTriangles"] for r in rows)
    report["accepted"] = (report["geometryWithinTolerance"] and report["maxFixtureErrorMm"] <= MM
                          and report["maxBasisComponentChange"] <= AXIS
                          and all(not r["reversedWinding"] or (allow_flips and r["doubleSidedReturn"]
                                  and r["reversedWinding"] == r["triangles"][0]) for r in rows))
    return report, rows


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("source", type=Path)
    cli.add_argument("returned", type=Path)
    cli.add_argument("--allow-double-sided-flips", action="store_true")
    cli.add_argument("--details", action="store_true", help="Include a record per scenic object.")
    cli.add_argument("--expected-offset-mm", type=float, nargs=3, metavar=("X", "Y", "Z"), default=(0., 0., 0.),
                     help="Signed world displacement required on every fixture, in millimetres.")
    args = cli.parse_args()
    summary, details = check(args.source, args.returned, args.allow_double_sided_flips, args.expected_offset_mm)
    if args.details:
        summary["scenery"] = details
    print(json.dumps(summary, indent=2))
    raise SystemExit(0 if summary["accepted"] else 1)
