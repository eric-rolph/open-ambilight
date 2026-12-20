"""Compare a trusted linked fixture plot with pymvr and pygdtf. No file writes.

Optional local test dependencies: pymvr 1.0.7, pygdtf 1.4.5. Pass a permitted MVR.
Input resources and revised data stay in memory. Reports omit design names.
"""
import argparse
from dataclasses import dataclass, field
from importlib.metadata import version
from io import BytesIO
import json
import math
from pathlib import Path
import subprocess
from uuid import UUID, uuid5
from xml.etree import ElementTree
from zipfile import ZipFile

import pygdtf
import pymvr

ROOT = Path(__file__).resolve().parents[1]


def _compose(local, parent):
    # pymvr stores the local basis as rows, followed by the origin. Its
    # padding column is zero even for the origin, so add translation once.
    result = []
    for i, row in enumerate(local):
        values = [sum(row[k] * parent[k][j] for k in range(3)) +
                  (parent[3][j] if i == 3 else 0) for j in range(3)]
        if not all(math.isfinite(x) for x in values):
            raise ValueError("Invalid world transform")
        result.append(values + [0])
    return result


def _walk(children, parent, path=()):
    if children is None:
        return
    if len(path) > 64:
        raise ValueError("MVR nesting limit exceeded")
    for category in ("fixtures", "focus_points", "group_objects", "trusses", "scene_objects",
                     "supports", "video_screens", "projectors"):
        for node in getattr(children, category):
            world = _compose(node.matrix.matrix, parent)
            yield node, world, path
            if getattr(node, "child_list", None) is not None:
                yield from _walk(node.child_list, world, path + ((category, node.uuid.lower()),))


def fixtures(children):
    for node, _, _ in _walk(children, pymvr.Matrix(0).matrix):
        if isinstance(node, pymvr.Fixture):
            yield node


@dataclass
class _Plot:
    rows: dict = field(default_factory=dict)
    mounts: dict = field(default_factory=dict)
    profiles: dict = field(default_factory=dict)
    paths: dict = field(default_factory=dict)
    supports: dict = field(default_factory=dict)
    focuses: dict = field(default_factory=dict)
    targets: dict = field(default_factory=dict)
    count: int = 0


def _plot(raw):
    doc = pymvr.GeneralSceneDescription(BytesIO(raw))
    data = {}
    plot = _Plot()
    with ZipFile(BytesIO(raw)) as archive:
        for layer in doc.scene.layers.layers:
            layer_path = (("layers", layer.uuid.lower()),)
            for f, world, path in _walk(layer.child_list, layer.matrix.matrix, layer_path):
                key = f.uuid.lower()
                if not isinstance(f, (pymvr.Fixture, pymvr.FocusPoint)):
                    plot.supports[key] = (f, world, path)
                    continue
                if key in plot.mounts or key in plot.targets:
                    raise ValueError("Duplicate fixture or focus UUID")
                if isinstance(f, pymvr.FocusPoint):
                    plot.targets[key] = world
                    continue
                if not f.gdtf_spec or not f.gdtf_mode:
                    raise ValueError("Use unique fixtures with linked modes")
                plot.mounts[key] = world
                plot.paths[key] = path
                if f.focus:
                    plot.focuses[key] = f.focus.lower()
                name = f.gdtf_spec
                if not name.lower().endswith(".gdtf"):
                    name += ".gdtf"
                if name not in data:
                    profile = pygdtf.FixtureType(BytesIO(archive.read(name)))
                    data[name] = (profile.fixture_type_id, {
                        m.name: {b.dmx_break: b.channels_count for b in m.dmx_breaks}
                        for m in profile.dmx_modes})
                profile_id, modes = data[name]
                mode = modes[f.gdtf_mode]
                plot.profiles[key] = (profile_id, f.gdtf_mode)
                for a in f.addresses.addresses:
                    row = (key, a.dmx_break)
                    if row in plot.rows:
                        raise ValueError("Duplicate address for fixture break")
                    plot.rows[row] = (a.universe, a.address, mode[a.dmx_break + 1])
        # Detect branches unsupported by the independent reader, even if both
        # files lost the same child. A missing identity must never be invented.
        root = ElementTree.fromstring(archive.read("GeneralSceneDescription.xml"))
        for tag, table in (("Fixture", plot.mounts), ("FocusPoint", plot.targets)):
            ids = [n.get("uuid", "").lower() for n in root.iter(tag)]
            if len(ids) != len(table) or set(ids) != table.keys():
                raise ValueError("Unresolved MVR hierarchy or missing " + tag + " identity")
    plot.count = len(data)
    return plot


def read(raw):
    plot = _plot(raw)
    return plot.rows, plot.mounts, plot.count


def _near(a, b):
    # Absolute tolerance in mm for positions and unitless for basis vectors.
    return all(math.isclose(x, y, abs_tol=1e-6, rel_tol=0)
               for row, ref in zip(a, b) for x, y in zip(row[:3], ref[:3]))


def _nightfall_unit(number):
    namespace = UUID("bf19c2cd-4161-5d6d-90be-7c3bd26d0fe8")
    return str(uuid5(namespace, f"fixture/night-amphitheatre-{number}"))


def _nightfall_patch():
    # Independent reference for the extended Red Rocks study. Banks start on
    # fresh universes. The two decoder banks use 384 slots per port.
    banks = [
        # First fixture, count, universe, units per universe, footprint
        (1, 96, 1, 7, 65), (97, 48, 15, 9, 54), (145, 24, 21, 34, 15),
        (169, 24, 22, 7, 68), (321, 48, 26, 5, 89),
        (193, 128, 36, 2, 192), (369, 32, 100, 16, 24),
    ]
    return {(_nightfall_unit(first + i), 0):
            (universe + i // per, 1 + i % per * width, width)
            for first, count, universe, per, width in banks for i in range(count)}


def _supports(raw, ids, revision):
    # The manifest covers all assignments, including the flat fixtures. It
    # must not stand in for a missing or altered public parent relationship.
    with ZipFile(BytesIO(raw)) as archive:
        root = ElementTree.fromstring(archive.read("GeneralSceneDescription.xml"))
    meta = root.find("./UserData/Data[@provider='Open Ambilight']")
    if meta is None:
        raise ValueError("Missing Studio support manifest")
    manifest = json.loads(meta.text)["hangs"]
    if manifest["version"] != revision:
        raise ValueError("Unexpected Studio support manifest version")
    if revision == 2:
        # The patch reference is bank-ordered, while Studio has always kept
        # this show's operator rows in ascending unit-number order.
        order = [_nightfall_unit(i) for i in range(1, 401)]
        if manifest.get("order") != [uid for uid in order if uid in ids]:
            raise ValueError("Unexpected Studio console order")
    pairs = manifest["owners"]
    owners = dict(pairs)
    if len(pairs) != len(owners) or owners.keys() != ids:
        raise ValueError("Incomplete or duplicate Studio support assignments")
    return owners


def _tour_mesh(raw, node):
    """Read the actual file linked by the support, independently of UserData."""
    with ZipFile(BytesIO(raw)) as archive:
        root = ElementTree.fromstring(archive.read("GeneralSceneDescription.xml"))
        ids = [n.get("uuid").lower() for n in root.iter() if "uuid" in n.attrib]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate public object UUID")
        geometry = node.geometries
        if not geometry or geometry.symbol or len(geometry.geometry3d) != 1:
            raise ValueError("Expected one touring truss mesh")
        link = geometry.geometry3d[0]
        if (not _near(link.matrix.matrix, pymvr.Matrix(0).matrix)
                or archive.namelist().count(link.file_name) != 1):
            raise ValueError("Invalid touring truss mesh link or offset")
        mesh = archive.read(link.file_name)
        if not mesh.startswith(b"glTF"):
            raise ValueError("Expected touring truss GLB")
        return mesh


def verify_nightfall_return(base: bytes, incoming: bytes, approved: bytes):
    """Verify the synthetic Nightfall exchange in nightfall_drawing.ts."""
    original, external, saved = map(_plot, (base, incoming, approved))
    expected = _nightfall_patch()
    key = "f70b4fb8-8658-53bb-828c-ccb1d93e0618"  # First Rivale
    retired = "c9ae05f5-58b0-5034-a44f-b4a0cdac0a69"  # Apron 32
    focus = "3ca94a9b-9d2b-50ee-a137-01760f4c83c5"
    house = "4332cdaf-263c-5917-a653-504cc2c3f2ab"
    tour = "e7c0ebb9-015b-53be-a4e2-9ea12620a351"
    clamp = "773f6162-461b-55dc-8b71-ee139a361753"
    lighting = (("layers", "16dbdc05-5a90-504a-88bd-d6551e1aecab"),)
    scenery = (("layers", "bd652228-85b1-5eda-a1ec-a0f6069a0222"),)
    if (original.rows != expected or original.mounts.keys() != {uid for uid, _ in expected}
            or original.count != 7 or original.profiles[key] !=
            ("896e6e5d-e877-5341-96ee-b865d42b3bf3", "Extended 65 ch V117")):
        raise ValueError("Unexpected Nightfall base patch or profile")
    del expected[retired, 0]
    expected[key, 0] = (1, 1, 42)
    modes = original.profiles.copy()
    del modes[retired]
    modes[key] = ("b267d322-d3db-53ef-8f05-d5cd3e1f0bd7", "Standard 42 ch V117")
    for stage, plot in (("incoming", external), ("approved", saved)):
        if plot.rows != expected or plot.profiles != modes or plot.count != 8:
            raise ValueError(f"Nightfall {stage} patch, UUID or GDTF mode mismatch")
        for uid, mount in plot.mounts.items():
            if uid != key and not _near(mount, original.mounts[uid]):
                raise ValueError(f"Unexpected {stage} mount change on {uid}")

    def at(x, y=0, z=0):
        return [(1, 0, 0), (0, 1, 0), (0, 0, 1), (x, y, z)]

    for stage, plot, target, position in (
        ("base", original, 0, at(-11900, -6400, 12810)),
        ("incoming", external, 450, at(-11650, -2600, 12152)),
        ("approved", saved, 450, at(-11650, -2600, 12152)),
    ):
        if not _near(plot.mounts[key], position):
            raise ValueError(f"Unexpected {stage} Rivale world transform")
        if (plot.focuses != {key: focus} or plot.targets.keys() != {focus}
                or not _near(plot.targets[focus], at(target))):
            raise ValueError(f"Unexpected {stage} plot focus")
    if (set(original.paths.values()) != {lighting} or len(original.supports) != 21
            or original.supports[tour][2] != scenery
            or not _near(original.supports[tour][1], at(0, -2600, 12592))):
        raise ValueError("Unexpected base scenery or fixture ancestry")
    mesh = _tour_mesh(base, original.supports[tour][0])
    truss_path = lighting + (("trusses", tour),)
    full_path = truss_path + (("group_objects", clamp),)
    for stage, plot, raw in (("incoming", external, incoming), ("approved", saved, approved)):
        if plot.paths[key] != full_path:
            raise ValueError(f"Expected {stage} Rivale in its touring truss and clamp")
        if any(path != original.paths[uid] for uid, path in plot.paths.items() if uid != key):
            raise ValueError(f"Unexpected {stage} ancestry on another fixture")
        if plot.supports.keys() != original.supports.keys() | {clamp}:
            raise ValueError(f"Unexpected {stage} support inventory")
        if _tour_mesh(raw, plot.supports[tour][0]) != mesh:
            raise ValueError(f"Changed {stage} touring truss mesh")
        # Counteracting local edits can preserve a fixture's world matrix
        # while the carrier or clamp has moved. Test each node separately.
        for uid, (previous_node, world, path) in original.supports.items():
            current_node, current, ancestry = plot.supports[uid]
            same_type = uid == tour or type(previous_node) is type(current_node)
            if not same_type or not _near(current, world) or ancestry != (lighting if uid == tour else path):
                raise ValueError(f"Unexpected {stage} support transform or parent on {uid}")
        if (plot.supports[clamp][2] != truss_path
                or not _near(plot.supports[clamp][1], at(250, -2600, 12592))):
            raise ValueError(f"Unexpected {stage} clamp transform or parent")
    owners = _supports(base, original.mounts.keys(), 1)
    if owners[key] != house:
        raise ValueError("Unexpected house support")
    del owners[retired]
    owners[key] = tour
    if _supports(approved, saved.mounts.keys(), 2) != owners:
        raise ValueError("Unexpected approved support assignments")
    return dict(readers={p: version(p) for p in ("pymvr", "pygdtf")},
                fixtures=[len(p.mounts) for p in (original, external, saved)],
                slots=[sum(width for _, _, width in p.rows.values()) for p in (original, external, saved)],
                unchangedMounts=len(saved.mounts) - 1, movedMm=[250, 3800, -658], focusXmm=[0, 450, 450],
                firstAddress="U1.001", footprint=[65, 42, 42], publicParent="Truss / GroupObject",
                approvedSupport="Public Truss / GroupObject and Studio manifest v2",
                unchangedSceneryTransforms=len(original.supports), touringMeshBytes=len(mesh),
                tolerance=1e-6)


def compare(path):
    raw = subprocess.check_output(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/check_mvr.ts", str(path), "--cross-check"],
        cwd=ROOT, timeout=90)
    head, revised = raw.split(b"\n", 1)
    requested = json.loads(head)
    studio = {(uid, part): (u, slot, count) for uid, part, u, slot, count in requested}
    before, old, profiles = read(path.read_bytes())
    after, new, repeated = read(revised)
    if not before or len(studio) != len(requested) or before != studio or after != studio:
        raise ValueError("Fixture identity, break, start or channel footprint disagrees across readers")
    if profiles != repeated or old.keys() != new.keys():
        raise ValueError("Changed fixture or profile inventory")
    changed = [key for key in old if not _near(old[key], new[key])]
    if len(changed) != 1:
        raise ValueError("Expected one changed mount and an unchanged profile inventory")
    key = changed[0]
    # check_mvr.ts edits world X, which may be an entirely different local
    # axis under a rotated carrier. Check every axis of the returned mount.
    target = [row[:] for row in old[key]]
    target[3][0] += 250 if new[key][3][0] > target[3][0] else -250
    if not _near(target, new[key]):
        raise ValueError("Expected a 250 mm world X move with unchanged basis")
    return dict(fixtures=len(old), linkedProfiles=profiles, addresses=len(studio),
                slots=sum(v[2] for v in studio.values()), revisedMounts=1, differences=0,
                scope="Studio vs pymvr and pygdtf, identities, breaks, starts, widths and 250 mm world X move")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plot", type=Path)
    print(json.dumps(compare(parser.parse_args().plot.resolve()), indent=2))
