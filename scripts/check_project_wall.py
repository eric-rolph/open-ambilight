"""Verify the Studio production archive with independent readers and a virtual 40 Hz rig."""
import json
from math import floor
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import opentimelineio as otio

ROOT = Path(__file__).resolve().parents[1]


def studio(action, directory):
    result = subprocess.run(
        ['node', 'node_modules/jiti/lib/jiti-cli.mjs', 'scripts/check_project_wall.ts', action, directory],
        cwd=ROOT, check=True, encoding='utf-8', stdout=subprocess.PIPE, timeout=600,
    )
    return json.loads(result.stdout) if result.stdout else None


def compare(actual, expected):
    if isinstance(expected, dict):
        assert actual.keys() == expected.keys()
        for key, value in expected.items():
            compare(actual[key], value)
    elif isinstance(expected, list):
        assert len(actual) == len(expected)
        for left, right in zip(actual, expected):
            compare(left, right)
    elif isinstance(expected, float):
        assert abs(actual - expected) < 1e-9
    else:
        assert actual == expected


def check(directory):
    studio('export', directory)
    with ZipFile(directory / 'production.zip') as archive:
        wall = json.loads(archive.read('production.json'))['wallScore']
        assert wall == json.loads(archive.read('show.json'))['wallScore']
        score = wall['score']
        assert json.loads(archive.read('video/wall.json')) == {
            **score, 'format': 'open-ambilight/walls-2', 'music': wall['music'], 'duration': wall['duration'],
        }
        for name in ['wall.otio', 'wall.edl']:
            (directory / name).write_bytes(archive.read('video/' + name))
    native = otio.adapters.read_from_file(str(directory / 'wall.otio'))
    timeline = native.video_tracks()[0]
    rounded = otio.adapters.read_from_file(str(directory / 'wall.edl'), rate=30).video_tracks()[0]
    assert len(timeline) == len(rounded) == len(score['scenes']) == 62
    assert abs(timeline.duration().to_seconds() - wall['duration']) < 1e-9
    assert abs(rounded.duration().value - floor(wall['duration'] * 30 + .5)) < 1e-6
    slots = set()
    for cut, clip, edit in zip(score['scenes'], timeline, rounded):
        slot = cut.get('slot', 0)
        if slot:
            slots.add(slot)
        reel = f'SLOT{slot:04d}' if slot else 'LOOK%04d' % (cut['look'] + 1)
        assert edit.metadata['cmx_3600']['reel'] == clip.media_reference.name == reel
        assert clip.name == cut['name']
        for source, exact, frames in [
            (cut['time'], clip.range_in_parent().start_time, edit.range_in_parent().start_time),
            (cut.get('inPoint', 0), clip.source_range.start_time, edit.source_range.start_time),
        ]:
            assert abs(exact.to_seconds() - source) < 1e-9
            assert abs(frames.value - floor(source * 30 + .5)) < 1e-6
    assert slots == set(range(1, 7))
    print(f'OpenTimelineIO {otio.__version__} checked all 62 cuts, six source slots and 30 fps CMX frames.', flush=True)
    timeline[1].name = 'Skyline return'
    score['scenes'][1]['name'] = timeline[1].name
    otio.adapters.write_to_file(native, str(directory / 'return.otio'))
    restored = studio('return', directory)
    compare(restored['score'], score)
    print('Returned score matches with one renamed cut. Encoded output identical with and without the edit.')
    print(json.dumps(restored['report']))


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled.')
    with TemporaryDirectory() as folder:
        check(Path(folder))
