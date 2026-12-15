"""Compare a trusted linked fixture plot with pymvr and pygdtf. No file writes.

Optional local test dependencies: pymvr 1.0.7, pygdtf 1.4.5. Pass a permitted MVR.
Input resources and revised data stay in memory. Reports omit design names.
"""
import argparse
from io import BytesIO
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

import pygdtf
import pymvr

ROOT = Path(__file__).resolve().parents[1]


def fixtures(children):
    if children is None:
        return
    yield from children.fixtures
    for group in children.group_objects:
        yield from fixtures(group.child_list)


def read(raw):
    doc = pymvr.GeneralSceneDescription(BytesIO(raw))
    data = {}
    rows = {}
    placements = {}
    with ZipFile(BytesIO(raw)) as archive:
        for layer in doc.scene.layers.layers:
            for f in fixtures(layer.child_list):
                key = f.uuid.lower()
                if not f.gdtf_spec or not f.gdtf_mode or key in placements:
                    raise ValueError("Use unique fixtures with linked modes")
                placements[key] = f.matrix.matrix
                name = f.gdtf_spec
                if not name.lower().endswith(".gdtf"):
                    name += ".gdtf"
                if name not in data:
                    profile = pygdtf.FixtureType(BytesIO(archive.read(name)))
                    data[name] = {m.name: {b.dmx_break: b.channels_count for b in m.dmx_breaks}
                                  for m in profile.dmx_modes}
                mode = data[name][f.gdtf_mode]
                for a in f.addresses.addresses:
                    row = (key, a.dmx_break)
                    if row in rows:
                        raise ValueError("Duplicate address for fixture break")
                    rows[row] = (a.universe, a.address, mode[a.dmx_break + 1])
    return rows, placements, len(data)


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
    if profiles != repeated or old.keys() != new.keys() or sum(old[k] != new[k] for k in old) != 1:
        raise ValueError("Expected one changed mount and an unchanged profile inventory")
    return dict(fixtures=len(old), linkedProfiles=profiles, addresses=len(studio),
                slots=sum(v[2] for v in studio.values()), revisedMounts=1, differences=0,
                scope="Studio import and revision vs pymvr and pygdtf, fixture identities, breaks, starts and widths")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plot", type=Path)
    print(json.dumps(compare(parser.parse_args().plot.resolve()), indent=2))
