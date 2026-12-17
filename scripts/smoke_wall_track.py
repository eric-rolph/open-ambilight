"""Rehearse a 400-fixture wall edit, approval and editorial round trip in isolated Chrome."""
import argparse
import copy
import io
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import expect, sync_playwright


def run(page, base, evidence):
    q = page.locator
    errors, writes = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def restrict(route):
        r = route.request
        if r.method not in ('GET', 'HEAD'):
            writes.append(r.method)
        elif r.url.startswith(base) and '/api/' not in r.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(16000)
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def download(button, filename=None):
        with page.expect_download() as result:
            q(button).click()
        if filename and evidence:
            result.value.save_as(evidence / filename)
        return result.value.path().read_bytes().decode('utf-8-sig')

    def save(name=None):
        q('button.project').first.click()
        data = json.loads(download('#dialog [data-act=save]', name and name + '.show.json'))
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def load(data, name='Rehearsal.show.json'):
        q('button.project').first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=open]').click()
        picker.value.set_files(dict(name=name, mimeType='application/json', buffer=json.dumps(data).encode()))

    def history(before, after):
        q('#undo').click()
        assert save() == before, 'Undo did not restore the previous show'
        q('#redo').click()
        assert save() == after, 'Redo did not recover the edited show'

    def wall_image(key):
        q('#wd-' + key).click()
        expect(q('#wd-' + key)).to_have_attribute('aria-pressed', 'true')
        data = q('#wd-feed').screenshot()
        if evidence:
            (evidence / (key + '.png')).write_bytes(data)
        image = Image.open(io.BytesIO(data)).convert('RGB')
        assert max(ImageStat.Stat(image).stddev) > 5, key + ' preview is blank'
        return image

    def distance(a, b):
        return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3

    def check_edl(text, cuts, duration):
        # CMX stores cuts at frame precision. Check the generator reels,
        # source ranges and each record boundary, including the song end.
        def frames(tc):
            h, m, s, f = map(int, tc.split(':'))
            return ((h * 60 + m) * 60 + s) * 30 + f

        assert '* OA RATE 30' in text
        events = [line.split() for line in text.splitlines() if re.match(r'^\d{3}\s', line)]
        assert len(events) == len(cuts)
        boundaries = [round(s['time'] * 30) for s in cuts] + [round(duration * 30)]
        for i, (event, cut) in enumerate(zip(events, cuts)):
            assert event[:4] == [f'{i + 1:03}', f"LOOK{cut['look'] + 1:04}", 'V', 'C']
            a, b = boundaries[i:i + 2]
            assert list(map(frames, event[4:])) == [0, b - a, a, b]

    page.goto(base + '?show=nightfall&mix=showcase&at=31.15&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=25000)
    original = save('before')
    assert 'wallScore' not in original and len(original['fixtures']) == 400
    page.keyboard.press('Control+k')
    q('#sa-light-words').fill('Make the video wall at the first drop teal and amber')
    q('#sa-light-preview').click()
    expect(q('#sa-lines')).to_have_value('wall 3 colors teal amber')
    capture('assistant')
    if q('#sa-ack').is_visible():
        q('#sa-ack').check()
    q('#sa-apply').click()
    expect(q('#sa-apply')).to_be_hidden()
    ribbon = q('.wall-ribbon button')
    expect(ribbon).to_have_count(9)
    directed = save('directed')
    assert {k: v for k, v in directed.items() if k != 'wallScore'} == original
    scenes = directed['wallScore']['score']['scenes']
    assert len(scenes) == 9 and abs(scenes[2]['time'] - 30.205) < .001
    assert (scenes[2]['ink'], scenes[2]['flare']) == ('#02d2bc', '#ff970f')
    history(original, directed)
    print('Assistant edit and history verified.', flush=True)

    ribbon.nth(2).click()
    expect(q('#wd-reading')).to_contain_text('03')
    expect(q('#wd-cuts button')).to_have_count(9)
    expect(q('#wd-cues button')).to_have_count(len(directed['cues']))
    q('#wd-view').select_option('wall')
    before = wall_image('original')
    timestamp = q('#wd-time').inner_text()
    q('#wd-request').fill('Crown, violet and cyan')
    q('#wd-try').click()
    expect(q('#wd-status')).to_contain_text('wall 3 look crown')
    draft = wall_image('draft')
    expect(q('#wd-reading')).to_contain_text('Crown')
    expect(q('#wd-time')).to_have_text(timestamp)
    restored = wall_image('original')
    expect(q('#wd-time')).to_have_text(timestamp)
    delta, residual = distance(before, draft), distance(before, restored)
    print(f'Mean RGB change at {timestamp}: {delta:.2f}, after switching back: {residual:.2f}.', flush=True)
    assert delta > 3 and residual < delta / 5, 'A/B did not change and restore the paused generator'
    q('#wd-draft').click()
    q('#wd-gain').fill('75')
    expect(q('#wd-pin')).to_have_attribute('aria-pressed', 'true')
    expect(q('#wd-one')).to_be_disabled()
    held = {**scenes[2], 'look': int(q('#wd-look').input_value()), 'ink': '#9034ff', 'flare': '#05edff',
            'gain': 75, 'pinned': True}
    q('#wd-brief').select_option('cinema')
    q('#wd-all').click()
    expect(q('#wd-status')).to_contain_text('1 pinned and kept')
    expect(q('#wd-reading')).to_contain_text('Crown')
    expect(q('#wd-gain')).to_have_value('75')
    capture('redraft')

    q('#wd-files summary').click()
    score = json.loads(download('#wd-json', 'Nightfall.walls.json'))
    timeline = json.loads(download('#wd-otio', 'Nightfall.walls.otio'))
    edl = download('#wd-edl', 'Nightfall.walls.edl')
    cuts = score['scenes']
    assert score['music'] == original['beatSha256'] and score['duration'] == original['duration']
    assert len(cuts) == 9 and cuts[2] == held
    for i, (cut, scene) in enumerate(zip(cuts, scenes)):
        assert cut != scene, f'Shot {i + 1} was not redrafted or edited'
        for key in ('time', 'name', 'slot', 'inPoint', 'laser', 'flash', 'power'):
            assert cut.get(key) == scene.get(key), (i, key)
    clips = timeline['tracks']['children'][0]['children']
    assert [c['name'] for c in clips] == [c['name'] for c in cuts]
    assert [c['metadata']['org.openambilight.walls']['scene'] for c in clips] == cuts
    check_edl(edl, cuts, score['duration'])
    q('#wd-save').click()
    expect(q('#wd-save')).to_be_hidden()
    edited = save('edited')
    assert {k: v for k, v in edited.items() if k != 'wallScore'} == original
    assert edited['wallScore']['score']['scenes'] == cuts
    history(directed, edited)
    print('Pinned shot, redraft, JSON, OTIO, EDL and history verified.', flush=True)

    # Switch to an earlier show first. Ignoring an imported file must fail.
    for show in ({**original, 'name': 'Before wall edits'}, edited):
        load(show)
        expect(q('button.project span').first).to_have_text(show['name'])
        assert save() == show
    expect(ribbon).to_have_count(9)

    clips[0]['name'] = 'New morning'
    load(timeline, 'Revision.otio')
    expect(q('#wd-status')).to_contain_text('Inspect this draft')
    expect(q('#wd-import')).to_contain_text('Wall metadata restored')
    expect(q('#wd-cuts button').first).to_contain_text('New morning')
    capture('editorial')
    q('#wd-save').click()
    expect(q('#wd-save')).to_be_hidden()
    revised = save('revised')
    expected = copy.deepcopy(edited)
    expected['wallScore']['score']['scenes'][0]['name'] = 'New morning'
    assert revised == expected, 'OTIO changed more than the first shot name'
    history(edited, revised)

    clips[2]['name'] = 'Conflicting revision'
    load(timeline, 'Conflict.otio')
    expect(q('#wd-status')).to_contain_text('Shot 3 is pinned')
    expect(q('#wd-save')).to_be_disabled()
    capture('blocked')
    q('#wd-exit').click()
    expect(q('#wd-exit')).to_be_hidden()
    assert save() == revised
    assert not errors and not writes, (errors, writes)
    print('PASS native reload, OTIO review and approval, pinned conflict blocked, no network writes.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    base = args.base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost')
            and base != 'https://eric-rolph.github.io/open-ambilight/'):
        parser.error('Use the published Studio or a loopback preview with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1600, 'height': 900}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base, args.evidence)
        finally:
            browser.close()
