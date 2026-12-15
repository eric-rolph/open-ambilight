"""Check Wall Studio in Chrome against OpenTimelineIO 0.18.1 and its CMX adapter."""
from pathlib import Path
import json
from math import floor
import sys
from tempfile import TemporaryDirectory

import opentimelineio as otio
from playwright.sync_api import expect, sync_playwright

RATES = {'23.976': 24000 / 1001, '24': 24, '25': 25, '29.97': 30000 / 1001, '29.97df': 30000 / 1001, '30': 30}
base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/').rstrip('/') + '/'
if not __debug__:
    raise SystemExit('Assertions required')


def compare(actual, expected):
    # Independent JSON encoders can differ at the last floating-point digit.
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


def smoke(page, root):
    q = page.locator
    problems = []
    page.set_default_timeout(10000)
    page.on('pageerror', lambda err: problems.append(str(err)))
    page.on('request', lambda r: problems.append(r.url) if 'private.invalid' in r.url else None)
    page.goto(base + 'walls.html?panel=direct')
    q('#pacing').select_option('fast')
    q('#brief').select_option('club')
    q('#draft').click()

    def save(button, name):
        with page.expect_download() as dl:
            q('#' + button).click()
        dl.value.save_as(root / name)
        return root / name

    def capture():
        return json.loads(save('save', 'edit.walls.json').read_text(encoding='utf-8'))

    def load(name):
        q('#score').set_input_files(root / name)
        expect(q('#timelineReview')).to_be_visible()

    base_score = capture()
    n = len(base_score['scenes'])
    assert n >= 30
    for rate, hz in RATES.items():
        q('#timelineRate').select_option(rate)
        path = save('edl', 'wall.edl')
        track = otio.adapters.read_from_file(str(path), rate=hz).video_tracks()[0]
        assert len(track) == n and abs(track.duration().value - round(182.72 * hz)) < 1e-5
        for cut, clip in zip(base_score['scenes'], track):
            assert abs(clip.range_in_parent().start_time.value - floor(cut['time'] * hz + 0.5)) < 1e-5
            assert abs(clip.source_range.start_time.value - floor(cut.get('inPoint', 0) * hz + 0.5)) < 1e-5
            assert clip.metadata['cmx_3600']['reel'] == 'LOOK%04d' % (cut['look'] + 1)
        print(rate, n, 'cuts verified')
    data = otio.adapters.read_from_file(str(save('otio', 'wall.otio')))
    track = data.video_tracks()[0]
    assert len(track) == n and abs(track.duration().to_seconds() - 182.72) < 1e-8
    track[0].name = 'Red Rocks opening'
    otio.adapters.write_to_file(data, str(root / 'edit.otio'))
    load('edit.otio')
    expect(q('#reviewStats')).to_contain_text('Wall metadata')
    q('#reviewApply').click()
    expect(q('#cueName')).to_contain_text('Red Rocks opening')
    base_score['scenes'][0]['name'] = track[0].name
    compare(capture(), base_score)
    q('#undo').click()
    expect(q('#cueName')).not_to_contain_text('Red Rocks opening')
    refs = otio.schema
    time = otio.opentime.RationalTime
    timeline = refs.Timeline(name='Separate editorial timeline')
    timeline.global_start_time = time(90000, 25)
    video = refs.Track(kind='Video')
    timeline.tracks.append(video)
    for i in range(120):
        source = refs.ExternalReference(target_url='https://private.invalid/reel%d.mov?secret' % (i % 6))
        video.append(refs.Clip(name='Shot %d' % i, media_reference=source,
                               source_range=otio.opentime.TimeRange(time(i, 25), time(38 if i < 112 else 39, 25))))
    path = root / 'external.otio'
    otio.adapters.write_to_file(timeline, str(path))
    load(path)
    expect(q('#reviewSlots div')).to_have_count(6)
    expect(q('#reviewLoss')).to_contain_text('3600.000')
    q('#reviewCancel').click()
    expect(q('#decisions button')).to_have_count(n)
    page.set_viewport_size({'width': 390, 'height': 844})
    load(path)
    assert q('#timelineReview').evaluate('e=>e.scrollWidth<=e.clientWidth')
    q('#reviewApply').click()
    expect(q('#decisions button')).to_have_count(120)
    score = capture()
    assert 'private.invalid' not in str(score)
    assert [s['slot'] for s in score['scenes']] == [1,2,3,4,5,6] * 20
    assert abs(score['scenes'][-1]['inPoint'] - 119 / 25) < 1e-7
    timeline.tracks.append(refs.Track(kind='Video'))
    otio.adapters.write_to_file(timeline, str(path))
    load(path)
    expect(q('#reviewApply')).to_be_disabled()
    q('#reviewCancel').click()
    assert capture() == score
    assert not problems, problems
    print('OTIO edited round trip, undo, 120 external clips, 6 offline sources, rejection and privacy passed')


with TemporaryDirectory() as temp, sync_playwright() as pw:
    chrome = pw.chromium.launch(channel='chrome', args=['--mute-audio'])
    smoke(chrome.new_page(viewport={'width': 1440, 'height': 930}, service_workers='block'), Path(temp))
    chrome.close()
