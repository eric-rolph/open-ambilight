"""Local or deployed Chrome rehearsal. All inputs come from this demo, no vendor files or hardware."""
from io import BytesIO
import re
import sys
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5284/').rstrip('/') + '/'
if not __debug__:
    raise SystemExit('Tests require Python assertions.')


def run(page):
    q = page.locator
    page.set_default_timeout(16000)

    def download(button):
        with page.expect_download() as pending:
            q('#fe-' + button).click()
        result = pending.value
        return dict(name=result.suggested_filename, mimeType='application/octet-stream',
                    buffer=result.path().read_bytes())

    def exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(payload):
        q('#fe-file').set_input_files(payload)

    page.goto(base + '?show=nightfall&mix=redrocks&panel=exchange&at=42', wait_until='domcontentloaded')
    expect(q('#fe-summary')).to_contain_text('7 profiles · 40,440')
    expect(q('#fe-limit')).to_contain_text('1,872')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes · 21 set pieces · 32 cues')
    for width in [320, 390, 1280, 1440]:
        page.set_viewport_size(dict(width=width, height=920))
        for tab in [1, 2, 3, 0]:
            q(f'[data-fe-tab="{tab}"]').click()
            assert q('#fe').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (width, tab)
        assert q('#fe-profiles .fe-grid').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
        assert q('#fe-profiles td:nth-child(2)').evaluate_all(
            'cells => cells.every(el => el.scrollWidth <= el.clientWidth + 1)'), width
    profile = download('p0')
    plot = download('mvr')
    pack = download('zip')
    with ZipFile(BytesIO(pack['buffer'])) as archive:
        assert archive.testzip() is None
        assert archive.read('lighting/rig.mvr') == plot['buffer']
    with ZipFile(BytesIO(plot['buffer'])) as archive:
        assert archive.testzip() is None
        assert sum(n.endswith('.gdtf') for n in archive.namelist()) == 7
        assert sum(n.endswith('.glb') for n in archive.namelist()) == 21
        assert archive.read(profile['name']) == profile['buffer']
    with ZipFile(BytesIO(profile['buffer'])) as archive:
        assert archive.testzip() is None
        assert 'models/gltf/profile.glb' in archive.namelist()
        assert 'models/svg/profile.svg' in archive.namelist()
    q('[data-fe-tab="2"]').click()
    svg = download('svg')
    review(svg)
    expect(q('#fe-diff')).to_contain_text('400 matched · 0 changed')
    expect(q('#fe-apply')).to_be_disabled()
    # Move every fixture 1 mm in a vector editor, towards the middle of the plot.
    def shift(m):
        x = float(m[2])
        return m[1] + str(x + (1 if x < 2 else -1)).encode('ascii')

    moved, n = re.subn(rb'(<g id="oa-unit-[^>]+transform="translate\()([0-9.]+)', shift, svg['buffer'])
    assert n == 400
    review({**svg, 'buffer': moved})
    expect(q('#fe-diff')).to_contain_text('400 matched · 400 changed')
    q('#fe-next').click()
    expect(q('#fe-range')).to_contain_text('51–100 of 400')
    q('#fe-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    q('button[data-act=undo]').click()
    exchange()
    review(svg)
    expect(q('#fe-diff')).to_contain_text('400 matched · 0 changed')
    review(dict(name='plot.vwx', mimeType='application/octet-stream', buffer=b'unsupported'))
    expect(q('.fe-error')).to_contain_text('Vectorworks')
    expect(q('#fe-apply')).to_have_count(0)
    review(plot)
    expect(q('#mi-summary')).to_contain_text('400 fixtures with 400')
    expect(q('#mi-summary')).to_contain_text('21 objects')
    expect(q('#mi-apply')).to_be_enabled()
    exchange()
    review(profile)
    expect(q('#dialog')).to_contain_text(re.compile(r'OA [0-9a-f]{8} Rivale Profile'))
    expect(q('#profileEnable')).not_to_be_checked()
    exchange()
    review(pack)
    expect(q('#pkg-result')).to_contain_text('400 fixtures · 32 cues')
    expect(q('#pkg-result')).to_contain_text('12 FX · 21 objects')
    expect(q('#pkg-apply')).to_be_enabled()
    q('#pkg-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    expect(q('#fe-summary')).to_contain_text('7 profiles · 40,440')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    page = browser.new_page(reduced_motion='reduce', service_workers='block')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())
    page.on('request', lambda r: errors.append(r.url) if r.method == 'POST' else None)
    run(page)
    assert not errors, errors
    browser.close()
    print('Pass · 400 fixtures, MVR, GDTF, SVG, production ZIP recovery, unsupported input and four viewports')
