"""Independently compare trusted RPP copies with rpp 0.5 and a Studio master.

python -m pip install rpp==0.5
python scripts/check_reaper_copy.py show.json Nightfall.rpp [--original source.rpp]

Runs entirely offline. Only use trusted local files with this external parser.
No project playback, writing, plug-ins, API keys or media required.
"""
import argparse
import json
import math
from pathlib import Path
import re

import rpp


def new_point_metadata(fields, native=False):
    # REAPER 7.86 assigns a GUID and a ruler lane on save. Only accept that
    # layout for a standalone marker check. Studio's own writer must stay exact.
    if fields[:4] != ["0", "0", "1", "R"]:
        return False
    if len(fields) == 4:
        return True
    return (native and len(fields) == 7 and fields[5] == "0"
            and bool(re.fullmatch(r"[1-9]\d*", fields[6]))
            and bool(re.fullmatch(r"\{[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\}", fields[4], re.I | re.ASCII)))


def read_project(path):
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError("Choose an RPP up to 16 MiB.")
    project = rpp.loads(path.read_text(encoding="utf-8-sig"))
    if project.tag != "REAPER_PROJECT" or project.attrib[:1] != ["0.1"]:
        raise ValueError("Unsupported REAPER project.")
    return project


def points(project):
    found = {}
    for row in project:
        if not isinstance(row, list) or row[0] != "MARKER" or int(row[4]) & 1:
            continue
        number = int(row[1])
        if number in found:
            raise ValueError("Repeated point marker number.")
        found[number] = row
    return found


def check(show, copy, original=None):
    cues = show["cues"]
    names = {}
    for i, cue in enumerate(cues):
        name = cue["name"]
        names[name] = -1 if name in names else i
    actual = points(copy)
    supplied = points(original) if original is not None else {}
    matched = set()
    moved = 0
    for number, row in actual.items():
        tag = re.match(r"^\[OA ([1-9][0-9]*)\](?: |$)", row[3])
        i = int(tag[1]) - 1 if tag else names.get(row[3]) if not row[3].startswith("!") else None
        if i is None:
            continue
        if i in matched or not 0 <= i < len(cues):
            raise ValueError("Ambiguous or stale marker.")
        if not math.isclose(float(row[2]), cues[i]["time"], abs_tol=1e-8, rel_tol=0):
            raise ValueError(f"Wrong time for cue {i + 1}.")
        matched.add(i)
        if number in supplied:
            previous = supplied[number]
            moved += row[2] != previous[2]
            row[2] = previous[2]
        else:
            if row[3] != f'[OA {i + 1}] {cues[i]["name"]}' or not new_point_metadata(row[4:], original is None):
                raise ValueError("Unexpected new marker metadata.")
            copy.remove(row)
    if len(matched) != len(cues):
        raise ValueError("Missing cue marker.")
    if original is not None and original != copy:
        raise ValueError("Unexpected project edits outside matching marker times.")
    compared = original is not None
    return dict(cues=len(cues), points=len(actual), moved=moved if compared else None,
                added=len(actual) - len(supplied) if compared else None, originalCompared=compared)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("show", type=Path)
    cli.add_argument("copy", type=Path)
    cli.add_argument("--original", type=Path)
    args = cli.parse_args()
    show = json.loads(args.show.read_text(encoding="utf-8-sig"))
    original = read_project(args.original) if args.original else None
    print(json.dumps(check(show, read_project(args.copy), original)))
