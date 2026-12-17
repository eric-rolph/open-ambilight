"""Exercise a joint lighting, video and drawing revision through saved review and one undo."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_wall_transfer import column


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
    page.set_default_timeout(30000)
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)

    def record(name, data):
        if evidence:
            (evidence / name).write_bytes(data)

    def capture(name, selector=None):
        if not evidence:
            return
        if selector:
            q(selector).evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        page.mouse.move(1, 1)
        page.screenshot(path=evidence / (name + '.png'))

    def download(button):
        with page.expect_download() as result:
            q(button).click()
        return result.value.path().read_bytes()

    def save(name=''):
        q('button.project').first.click()
        data = download('#dialog [data-act=save]')
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        if name:
            record(name + '.show.json', data)
        return json.loads(data)

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)


    page.goto(base + '?show=nightfall&mix=showcase&at=31.15&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=30000)
    before = save('01 Original')
    assert 'wallScore' not in before and len(before['cues']) == 32
    q('button.wt-open').click()
    q('#wd-files summary').click()
    baseline = json.loads(download('#wd-json'))['scenes']
    q('#wd-exit').click()
    expect(q('#wd-exit')).to_be_hidden()
    assert len(baseline) == 9 and baseline[2]['look'] == 13
    tiles = [f for f in before['fixtures'] if f['kind'] == 'matrix']
    assert len(tiles) == 128
    q('[data-act=files]:visible').first.click()
    original = download('#dialog [data-act=exportMvr]')
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    moved = column(original, {f['name'] for f in tiles[::16]})
    record('Original.mvr', original)
    record('Wider wall.mvr', moved)

    def drawings():
        page.keyboard.press('/')
        q('.sm-search input').fill('CAD revision')
        with page.expect_file_chooser() as picker:
            q('.sm-search input').press('Enter')
        picker.value.set_files(mvr('Wider wall.mvr', moved))
        q('#mi-base').set_input_files(mvr('Original.mvr', original))
        expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
        expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 8 to update')
        expect(q('#mc-total')).to_contain_text('8 moved · 128 reframed')
        if not q('#mi-production').evaluate('e => e.open'):
            q('#mi-production > summary').click()

    def locked():
        expect(q('#mc-mode')).to_have_value('keep')
        expect(q('#mc-total')).to_contain_text('0 reframed · 128 locked')
        expect(q('#mc-new-area')).to_have_text('100% covered')

    def apply(name):
        q('#mi-apply').click()
        expect(q('#dialog')).to_be_hidden()
        return save(name)

    def undo():
        q('#undo').click()
        assert save() == before

    # Establish the independent control: moving equipment and preserving all
    # crops should only bind the implicit demo wall, with no changes to cues.
    drawings()
    q('#mc-mode').select_option('keep')
    locked()
    control = apply('02 Crops only')
    assert control == {**before, 'fixtures': control['fixtures'], 'wallScore': control['wallScore']}
    assert control['wallScore']['score']['scenes'] == baseline
    mapping = control['wallScore']['mapping']
    assert len(mapping) == 128
    assert {m['id']: m['uv'] for m in mapping} == {
        f['id']: [(i % 16 + .5) / 16, (i // 16 + .5) / 8, 1 / 16, 0, 0, 1 / 8]
        for i, f in enumerate(tiles)
    }
    changed = {f['id'] for f in tiles[::16]}
    for old, new in zip(before['fixtures'], control['fixtures'], strict=True):
        if old['id'] in changed:
            assert abs(new['x'] - old['x'] + 5.4 / before['venue']['width']) < .00001
            assert new == {**old, 'x': new['x']}
        else:
            assert new == old
    undo()
    print('Eight cabinet moves and 128 original crops verified.')
    drawings()
    q('#mc-mode').select_option('keep')
    q('#mi-sections').click()
    rows = q('#ss-parts button')
    expect(rows).to_have_count(16)
    rows.nth(2).click()
    expect(q('#ss-end')).to_have_value('7')
    q('#ss-style').select_option('chrome')
    q('#ss-wall').select_option('crown')
    expect(q('#ss-pin')).to_be_checked()
    expect(q('#ss-look')).to_contain_text('Crown')
    capture('sections')
    q('#ss-stage').click()
    expect(q('#mi-score')).to_have_value('sections')
    expect(q('#mi-apply')).to_be_disabled()
    review = download('#mi-save-review')
    record('Production.cad.json', review)
    production = json.loads(review)['production']
    assert production['sections'][2] == dict(end=7, style='chrome', pinned=True, wall='crown')
    assert production['wall'] == {'mode': 'keep'}
    assert len(production['analysis']) == 64 and not production['originalLooks']
    q('#dialog footer [data-act=close]').click()
    expect(q('#dialog')).to_be_hidden()
    assert save() == before

    def resume():
        drawings()
        q('#mi-review-file').set_input_files(dict(name='Production.cad.json', mimeType='application/json',
                                                 buffer=review))
        expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
        expect(q('#mi-score')).to_have_value('sections')
        expect(q('#mi-apply')).to_be_disabled()
        locked()
        q('#mi-sections').click()
        rows.nth(2).click()
        expect(q('#ss-style')).to_have_value('chrome')
        expect(q('#ss-wall')).to_have_value('crown')
        expect(q('#ss-pin')).to_be_checked()
        q('#ss-close').click()
        q('#mi-prepare').click()
        expect(q('#mi-apply')).to_be_enabled()
        print(q('#mi-ready').inner_text())

    def proposed():
        expect(q('#mi-ready')).to_contain_text('1 cue rescored')
        expect(q('#mi-ready')).to_contain_text('2 wall shot changes')
        locked()
        expect(q('#mc-shot option')).to_have_count(10)
        expect(q('#mc-shot')).to_have_value('2')
        expect(q('#mc-result')).to_contain_text('10 shots · 1 pinned')
        expect(q('#mc-source')).to_contain_text('Vault → Crown')

    def compare(index, name):
        q('#mc-stage').click()
        expect(q('#mi-save-pair')).to_be_enabled()
        moment = before['cues'][index]['time'] + .85
        for side in ('before', 'after'):
            el = q('#mi-stage-' + side)
            expect(el).to_be_visible()
            assert abs(float(el.get_attribute('data-seconds')) - moment) < .00001
            assert el.evaluate("el => el.getContext('webgl2').getError()===0")
        record(name + '.png', download('#mi-save-pair'))

    def keep():
        q('#mi-ribbon button').nth(6).click()
        q('#mi-keep').check()
        expect(q('#mi-ready')).to_contain_text('0 cues rescored')
        expect(q('#mi-proof')).to_contain_text('1 original look')
        expect(q('#mc-shot option')).to_have_count(9)
        locked()
        q('#mc-shot').select_option('2')
        expect(q('#mc-shot option:checked')).to_contain_text(baseline[2]['name'])

    resume()
    proposed()
    capture('prepared', '#mi-crops')
    compare(6, 'drop')
    q('#mc-shot').select_option('3')
    expect(q('#mc-source')).to_contain_text('Vault → Vault')
    compare(7, 'return')
    keep()
    capture('original', '#mi-crops')
    assert apply('03 Original look') == control
    undo()
    print('Keeping cue 7 reproduced the independent crop-only show exactly.')
    resume()
    proposed()
    keep()
    q('#mi-keep').uncheck()
    proposed()
    after = apply('04 Joint score')
    assert after == {**control, 'cues': after['cues'], 'wallScore': after['wallScore']}
    cue = after['cues'][6]
    assert after['cues'] == [*before['cues'][:6], cue, *before['cues'][7:]]
    old = before['cues'][6]
    assert {k for k in cue.keys() | old.keys() if cue.get(k) != old.get(k)} == {'layers', 'program', 'scoreOrigin'}
    origin = cue['scoreOrigin']
    assert origin['style'] == 'chrome' and origin['pinned'] and origin['author'] == 'operator'
    assert origin['from'] == cue['time'] and origin['to'] == before['cues'][7]['time']
    assert after['wallScore']['mapping'] == mapping
    cuts = after['wallScore']['score']['scenes']
    assert len(cuts) == 10 and cuts[2]['look'] == 15
    assert cuts[2].get('pinned') and not cuts[3].get('pinned')
    assert cuts[2]['time'] == cue['time'] and cuts[3]['time'] == after['cues'][7]['time']
    assert cuts[3] == {**baseline[2], 'time': origin['to'], 'transition': 'cut',
                       'generated': False, 'inPoint': cuts[3]['inPoint']}
    assert abs(cuts[3]['inPoint'] - (cuts[3]['time'] - cuts[2]['time'])) < 1e-7
    assert cuts[:2] == baseline[:2]
    for old, new in zip(baseline[3:], cuts[4:], strict=True):
        # A change in shot index can make automatic transitions explicit.
        assert {k: v for k, v in new.items() if k != 'transition'} == old
    undo()
    q('#redo').click()
    assert save() == after
    assert not errors and not writes, (errors, writes)
    print('PASS CAD review, synchronized cue 7 Crown and cue 8 Vault, 10 shots, 128 locks, undo and redo.')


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
