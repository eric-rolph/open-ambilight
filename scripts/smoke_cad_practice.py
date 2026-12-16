# Exercise an isolated CAD example and reimport the actual downloaded ZIP.
import argparse
from io import BytesIO
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile
from PIL import Image
from playwright.sync_api import expect, sync_playwright
from smoke_cad_stage import difference, picture


def run(page, base):
    q = page.locator
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(30000)

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    folder = Path(os.environ['OA_SHOTS']) if os.environ.get('OA_SHOTS') else None
    if folder:
        folder.mkdir(parents=True, exist_ok=True)

    def save():
        with page.expect_download() as saved:
            page.keyboard.press('Control+s')
        return saved.value.path().read_bytes()

    def visit(suffix):
        page.goto(base + '?show=strip' + suffix, wait_until='domcontentloaded', timeout=60000)
        q('button.project').wait_for()

    visit('')
    original = save()
    assert json.loads(original)['fixtures'][0]['ledCount'] == 120
    page.keyboard.press('/')
    search = q('.sm-search input')
    search.fill('How do I compare stages?')
    q('[data-guide="return"]').click()
    q('.sm-guide [data-act="cadPractice"]').press('Enter')
    left, right = q('#mi-stage-before'), q('#mi-stage-after')
    lower, delta = q('#mi-lower'), q('#mi-delta')
    expected = '143 of 40,440 shared DMX slots changed'
    expect(delta).to_contain_text(expected, timeout=30000)
    expect(q('#mi-cue')).to_have_value('6')
    expect(q('#mi-wall-source')).to_contain_text('Demo wall')
    expect(q('#mi-apply')).to_have_count(0)
    expect(q('#mi-mount-summary')).to_have_text('24 mount offsets changed')
    if folder:
        page.screenshot(path=folder / 'practice.png')

    # Compare source pixels. Dialog widths change the scale of a browser screenshot.
    def export_pair():
        with page.expect_download() as pending:
            q('#mi-save-pair').click()
        return Image.open(BytesIO(pending.value.path().read_bytes())).convert('RGB').crop((32, 158, 1328, 558))

    source = export_pair()
    a, b = picture(left), picture(right)
    assert difference(a, b) > 1
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    lower.uncheck()
    expect(delta).to_have_text('0 of 40,440 shared DMX slots changed', timeout=20000)
    expect(q('#mi-mounts')).to_be_hidden()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    assert difference(picture(left), picture(right)) < .1
    lower.check()
    expect(q('#mi-mounts')).to_be_visible(timeout=15000)
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    q('#mi-compare-mode').select_option('wipe')
    q('#mi-wipe').press('ArrowLeft')
    expect(q('#mi-wipe')).to_have_value('49')
    expect(q('#mi-wipe')).to_have_attribute('aria-valuetext', '49% Studio, 51% Lowered row')
    q('#mi-mounts summary').press('Enter')
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 940})
        for selector in ('#dialog', '#mi-body', '#mi-exercise', '#mi-stage-pair', '#mi-mounts', '#dialog footer'):
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (width, selector)
        if width == 390 and folder:
            left.evaluate("e=>e.scrollIntoView({block:'center'})")
            page.screenshot(path=folder / 'mobile.png')
    with page.expect_download() as zipfile:
        q('#mi-kit').click()
    content = zipfile.value.path().read_bytes()
    if folder:
        (folder / 'Nightfall-CAD-practice.zip').write_bytes(content)
    q('#dialog footer [data-act=close]').click()
    expect(q('#dialog')).to_be_hidden()
    assert save() == original
    print('PASS guide, paired MVR example, original positions restored at +25 ms, 4 widths, exact strip preservation')
    visit('&panel=cadPractice')
    expect(delta).to_contain_text(expected, timeout=30000)
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    before = save()
    page.keyboard.press('/')
    search.fill('stage comparison practice')
    search.press('Enter')
    expect(q('#mi-lower')).to_be_visible(timeout=25000)
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    assert save() == before
    print('PASS direct link, search and closing during preview')
    with ZipFile(BytesIO(content)) as kit:
        assert kit.testzip() is None and len(kit.namelist()) == 4

        def file(name):
            return dict(name=name, mimeType='application/json' if name.endswith('.json') else 'application/zip',
                        buffer=kit.read(name))

        q('button.project').click()
        with page.expect_file_chooser() as choose:
            q('#dialog [data-act=open]').click()
        choose.value.set_files(file('Nightfall.show.json'))
        expect(q('button.project')).to_contain_text('Nightfall')
        restored = save()
        assert json.loads(restored) == json.loads(kit.read('Nightfall.show.json'))
        page.keyboard.press('/')
        search.fill('CAD revision')
        with page.expect_file_chooser() as choose:
            search.press('Enter')
        choose.value.set_files(file('02 Lower 24 heads.mvr'))
        q('#mi-base').set_input_files(file('01 Original.mvr'))
        expect(q('#mi-ancestor')).to_contain_text('01 Original.mvr', timeout=25000)
        q('#mi-jump-stage').press('Enter')
        q('#mi-cue').select_option('main/6')
        q('#mi-start').click()
        q('#mi-wall').check()
        expect(delta).to_contain_text(expected, timeout=25000)
        expect(q('#mi-wall-source')).to_contain_text('Demo wall')
        returned = export_pair()
        if folder:
            source.save(folder / 'from-sample.png')
            returned.save(folder / 'from-mvr.png')
        print('Strongest mean pixel difference at fixed resolution', difference(source, returned))
        assert source.tobytes() == returned.tobytes()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        assert save() == restored
    assert not errors, errors
    print('PASS downloaded ZIP reimported through CAD revision, matching 3D views and DMX delta, Cancel preserved show, no writes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    base = parser.parse_args().base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https') or url.query or url.fragment or
            (base != 'https://eric-rolph.github.io/open-ambilight/' and url.hostname not in ('127.0.0.1', '::1', 'localhost'))):
        parser.error('Use a loopback preview or the official demo with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 940}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base)
        finally:
            browser.close()
