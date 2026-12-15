"""Offline Chrome rehearsal of a Nightfall FSEQ render, return and cue preview."""
from io import BytesIO
import json
import re
import sys
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from check_fseq import Sequence


def run(page, url):
    q = page.locator
    page.set_default_timeout(20000)

    def download(selector):
        with page.expect_download() as pending:
            q(selector).click()
        return pending.value

    def project():
        with ZipFile(BytesIO(download('#fe-zip').path().read_bytes())) as archive:
            return json.loads(archive.read('show.json'))

    def compare(expected):
        q('#fq-compare').click()
        expect(q('#fq-result')).to_contain_text(expected)

    def reopen(raw, name):
        # Wait for a fresh review, never a stale result left over from the previous file.
        previous = q('#fq-compare').element_handle()
        q('#fe-file').set_input_files(dict(name=name, mimeType='application/octet-stream', buffer=raw))
        previous.wait_for_element_state('hidden')
        expect(q('#fq-offset')).to_have_value(re.compile(r'^0(?:\.0+)?$'))
        expect(q('#fq-compare')).to_be_enabled()

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&view=frames&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes', timeout=30000)
    expect(q('#fq-start')).to_be_visible()
    original = project()
    assert len(original['fixtures']) == 400 and len(original['cues']) == 32

    # A failed import cannot remain the comparison source of a subsequent render.
    q('#fe-file').set_input_files(dict(name='Invalid.fseq', mimeType='application/octet-stream', buffer=b'invalid'))
    expect(q('#fq-alert')).to_be_visible()
    q('#fq-start').fill('0')
    q('#fq-start').press('Tab')
    q('#fq-end').fill('0.175')
    q('#fq-end').press('Tab')
    if q('#fq-step').count():
        q('#fq-step').select_option('25')
    q('#fq-render').click()
    expect(q('#fq-save')).to_be_enabled()
    expect(q('#fq-frame')).to_have_attribute('min', '1')
    expect(q('#fq-frame')).to_have_attribute('max', '7')
    item = download('#fq-save')
    assert item.suggested_filename.lower().endswith('.fseq')

    # Verify the downloaded bytes with the independent Python parser.
    source = Sequence(item.path())
    assert (source.start, source.count, source.width, source.step) == (32, 7, 51584, 25), source.info
    assert not source.codec and not source.spans
    assert len(source.data) == 32 + 7 * 51584
    frames = list(source.frames())
    assert any(frames[0]) and any(f != frames[0] for f in frames[1:]), 'Expected animated lighting.'
    expect(q('#fq-status')).to_contain_text('400 covered · 0 incomplete · 0 disabled')
    compare('Exact match')
    reopen(source.data, 'Return.fseq')
    compare('Exact match')

    # Alter exactly one byte, away from the first frame and beyond the first universe.
    adjusted = bytearray(source.data)
    adjusted[source.start + 4 * source.width + 642] ^= 1
    reopen(bytes(adjusted), 'Single change.fseq')
    compare('First difference · frame 5 · channel 643')

    q('#fq-frame').press('Home')
    for _ in range(4):
        q('#fq-frame').press('ArrowRight')
    expect(q('#fq-frame')).to_have_value('5')
    expect(q('#fq-point')).to_have_text('0.100 s')
    expect(q('#fq-status')).to_contain_text('400 covered · 0 incomplete · 0 disabled')
    # U2/131 is the first slot of Nightfall's tenth moving head.
    q('#fq-fixture').select_option('10')
    expect(q('#fq-slot')).to_contain_text('Ch 643 · U2/131')
    expect(q('#fq-bank button b').first).to_have_text(str(frames[4][642] ^ 1))
    q('#fq-capture').click()
    expect(q('#fq-verified')).not_to_be_checked()
    q('#fq-verified').check()
    q('#fq-review').click()
    expect(q('#fq-draft')).to_be_visible()
    expect(q('#fq-draft')).to_contain_text(re.compile(r'\S'))
    expect(q('#fq-apply')).to_be_enabled()
    # A review alone must leave every cue, fixture, effect and show setting intact.
    assert project() == original
    # Verify the cue-only destination actually applied, then hold the same cue in a new render.
    q('#fq-target').select_option('11')
    expect(q('#fq-draft')).to_be_hidden()
    q('#fq-scope').select_option('one')
    q('#fq-mode').select_option('levels')
    q('#fq-review').click()
    expect(q('#fq-draft')).to_contain_text('Cue 12')
    q('#fq-apply').click()
    expect(q('#dialog')).to_be_hidden()

    def exchange():
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    exchange()
    edited = project()
    assert edited['cues'][11] != original['cues'][11]
    edited['cues'][11:13] = original['cues'][11:13]
    assert edited == original
    q('[data-fe-tab="3"]').click()
    q('#fe-frames').click()
    expect(q('#fq-point')).to_have_text(original['cues'][11]['name'])
    q('#fq-cue').click()
    assert abs(float(q('#fq-start').input_value()) - original['cues'][11]['time']) < 1e-6
    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert project() == original


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = br.new_page(viewport={'width': 1440, 'height': 960}, reduced_motion='reduce', service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        def read_only(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            if 'static.cloudflareinsights.com' in route.request.url:
                return route.abort()
            route.continue_()

        page.route('**/*', read_only)
        run(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/')
        assert not errors, errors
        br.close()
        print('Pass · 400 fixtures, 7 frames × 51,584 channels, exact return, one-byte edit, cue review, apply, hold and undo')
