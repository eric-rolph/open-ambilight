"""Move the first column in a Nightfall MVR, review the crops and undo the whole production.
Chrome, Playwright and Pillow. No hardware, models or external media required.
"""
import argparse
import io
import json
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import expect, sync_playwright
from smoke_cad_pairing import revise


def column(original, labels):
    def edit(root):
        root.remove(root.find('UserData'))
        panels = [f for f in root.findall('.//Fixture') if f.get('name') in labels]
        assert len(panels) == len(labels) == 8
        for panel in panels:
            matrix = panel.find('Matrix')
            left, xyz = matrix.text.rsplit('{', 1)
            x, rest = xyz.split(',', 1)
            matrix.text = left + '{' + str(float(x) - 5400) + ',' + rest

    return revise(original, edit)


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

    def image(side, name):
        el = q('#mi-stage-' + side)
        expect(el).to_be_visible()
        expect(q('#mi-save-pair')).to_be_enabled(timeout=30000)
        assert abs(float(el.get_attribute('data-seconds')) - moment) < .00001
        assert el.evaluate("el => el.getContext('webgl2').getError()===0")
        el.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        data = el.screenshot()
        record(name + '-' + side + '.png', data)
        rgb = Image.open(io.BytesIO(data)).convert('RGB')
        assert max(ImageStat.Stat(rgb).stddev) > 5
        return rgb

    def diff(left, right):
        return max(ImageStat.Stat(ImageChops.difference(left, right)).mean)

    page.goto(base + '?show=nightfall&mix=showcase&at=31.15&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=30000)
    stock = save()
    assert 'wallScore' not in stock
    page.keyboard.press('Control+k')
    q('#sa-lines').fill('wall 3 look crown colors teal amber gain 75 pin')
    q('#sa-review').click()
    if q('#sa-ack').is_visible():
        q('#sa-ack').check()
    q('#sa-apply').click()
    expect(q('#sa-apply')).to_be_hidden()
    before = save('01 Nightfall')
    tiles = [f for f in before['fixtures'] if f['kind'] == 'matrix']
    assert len(tiles) == 128
    held = before['wallScore']['score']['scenes'][2]
    assert held['pinned'] and held['gain'] == 75 and held['look'] == 15
    moment = held['time'] + .85
    q('[data-act=files]:visible').first.click()
    original = download('#dialog [data-act=exportMvr]')
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    moved = column(original, {f['name'] for f in tiles[::16]})
    record('Original.mvr', original)
    record('Wider wall.mvr', moved)
    page.keyboard.press('/')
    q('.sm-search input').fill('CAD revision')
    with page.expect_file_chooser() as picker:
        q('.sm-search input').press('Enter')
    picker.value.set_files(mvr('Wider wall.mvr', moved))
    q('#mi-base').set_input_files(mvr('Original.mvr', original))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
    print(q('#mi-summary').inner_text(), flush=True)
    expect(q('#mc-total')).to_contain_text('8 moved · 128 reframed')
    expect(q('#mc-shot')).to_have_value('2')
    capture('drawing', '#mi-layout')
    q('#mc-mode').select_option('fit')
    expect(q('#mc-old-area')).to_have_text('100% covered')
    coverage = q('#mc-new-area').inner_text()
    assert 40 < float(coverage.split('%')[0]) < 75, coverage
    print('Measured coverage', coverage, flush=True)
    capture('fit', '#mi-crops')
    print(q('#mc-info').inner_text(), q('#mc-source').inner_text(), flush=True)
    q('#mc-stage').click()
    expect(q('#mi-wall-source')).to_contain_text('Saved wall', timeout=25000)
    fit_left = image('before', 'fit')
    fit_right = image('after', 'fit')
    capture('fit-stage', '#mi-stage-pair')
    assert diff(fit_left, fit_right) > .1
    record('comparison-fit.png', download('#mi-save-pair'))
    q('#mc-mode').select_option('keep')
    expect(q('#mc-total')).to_contain_text('0 reframed · 128 locked')
    expect(q('#mc-new-area')).to_have_text('100% covered')
    capture('keep', '#mi-crops')
    q('#mc-stage').click()
    expect(q('#mi-wall-source')).to_contain_text('Saved wall')
    left = image('before', 'keep')
    right = image('after', 'keep')
    capture('keep-stage', '#mi-stage-pair')
    record('comparison-keep.png', download('#mi-save-pair'))
    changed, residual = diff(fit_right, right), diff(fit_left, left)
    print('Mean channel difference, new wall', changed, 'original', residual, flush=True)
    assert changed > .15 and residual < changed / 4
    q('#mc-id').select_option(tiles[0]['id'])
    q('#mc-origin').select_option('from/' + tiles[55]['id'])
    expect(q('#mc-total')).to_contain_text('1 reframed · 128 locked')
    expect(q('#mc-new-area')).to_have_text('99.2% covered')
    capture('override', '#mi-crops')
    q('#mc-origin').select_option('inherit')
    q('#mc-stage').click()
    expect(q('#mi-save-pair')).to_be_enabled()
    assert diff(image('after', 'restored'), right) < .05
    if evidence:
        page.set_viewport_size({'width': 390, 'height': 844})
        capture('phone', '#mi-crops')
        assert q('#mi-crops').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        page.set_viewport_size({'width': 1600, 'height': 900})
    review = download('#mi-save-review')
    record('Review.cad.json', review)
    data = json.loads(review)
    assert data['format'].endswith('-10') and data['production']['wall'] == {'mode': 'keep'}
    q('#mc-reset').click()
    expect(q('#mc-total')).to_contain_text('128 reframed')
    q('#mi-review-file').set_input_files(dict(name='Review.cad.json', mimeType='application/json', buffer=review))
    expect(q('#mc-mode')).to_have_value('keep', timeout=20000)
    expect(q('#mi-apply')).to_be_enabled()
    capture('apply', '#mi-crops')
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    revised = save('02 Wider wall')
    assert revised['cues'] == before['cues']
    assert revised['wallScore']['score'] == before['wallScore']['score']
    assert len(revised['wallScore']['mapping']) == 128
    diffs = [b['x'] - a['x'] for a, b in zip(before['fixtures'], revised['fixtures']) if a['x'] != b['x']]
    assert len(diffs) == 8 and all(abs(x + 5.4 / before['venue']['width']) < .00001 for x in diffs)
    capture('approved')
    q('#undo').click()
    assert save() == before
    capture('undo')
    q('#redo').click()
    assert save() == revised
    q('.wall-ribbon button').nth(2).click()
    q('#wd-brief').select_option('cinema')
    q('#wd-all').click()
    expect(q('#wd-status')).to_contain_text('1 pinned and kept')
    q('#wd-save').click()
    expect(q('#wd-save')).to_be_hidden()
    result = save('03 Redraft')
    assert result['wallScore']['mapping'] == revised['wallScore']['mapping']
    assert result['wallScore']['score']['scenes'][2] == held
    assert result['wallScore']['score'] != revised['wallScore']['score']
    # Stock Nightfall has no saved track. A single crop edit must bind its
    # score explicitly, survive a lighting rescore and remain reversible.
    q('button.project').first.click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=open]').click()
    picker.value.set_files(dict(name='Fresh.show.json', mimeType='application/json', buffer=json.dumps(stock).encode()))
    expect(q('.wall-ribbon button')).to_have_count(0)
    assert save() == stock
    page.keyboard.press('/')
    q('.sm-search input').fill('CAD revision')
    with page.expect_file_chooser() as picker:
        q('.sm-search input').press('Enter')
    picker.value.set_files(mvr('Wider wall.mvr', moved))
    expect(q('#mc-stage')).to_be_disabled()
    q('#mc-origin').select_option('from/' + tiles[55]['id'])
    expect(q('#mc-mode option:checked')).to_have_text('Save demo with overrides')
    expect(q('#mc-stage')).to_be_enabled()
    q('#mi-production > summary').click()
    q('#mi-score').select_option('ice')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-prepare').click()
    expect(q('#mi-apply')).to_be_enabled(timeout=25000)
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    rescored = save()
    assert len(rescored['wallScore']['mapping']) == 1
    assert rescored['wallScore']['mapping'][0]['uv'] == revised['wallScore']['mapping'][55]['uv']
    assert len(rescored['wallScore']['score']['scenes']) == 9 and rescored['cues'] != stock['cues']
    q('#undo').click()
    assert save() == stock
    assert not errors and not writes, (errors, writes)
    print('PASS crop transfer, 3D comparison, handoff, undo, redo, pins, redraft and stock rescore.')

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
            run(browser.new_page(viewport={'width': 1600, 'height': 900}, device_scale_factor=2 if args.evidence else 1, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base, args.evidence)
        finally:
            browser.close()
