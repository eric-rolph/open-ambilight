"""Test the complete Nightfall exchange with independent readers and a scene writer.

Install local test dependencies pymvr==1.0.7 and pygdtf==1.4.5.
Uses only generated demonstration data. No file writes or device access.
"""
from io import BytesIO
import json
import math
import subprocess
from xml.etree import ElementTree
from zipfile import ZipFile, ZIP_DEFLATED

from cross_read_mvr import fixtures, pymvr, read, ROOT

SCENE = "GeneralSceneDescription.xml"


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
                scenery=returned["scenery"], movedMm=250, unexpectedChanges=0)


if __name__ == "__main__":
    for setup in [("extended", 101, 40440), ("compact", 93, 37344)]:
        print(json.dumps(check(*setup)))
        print(json.dumps(check(*setup, repack=True)))
