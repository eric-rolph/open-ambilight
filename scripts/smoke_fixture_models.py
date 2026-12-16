"""Rehearse V4 fixture geometry in Chrome through File exchange, GDTF, MVR and stage."""
from copy import deepcopy
from io import BytesIO
import json
import math
from struct import unpack_from
import sys
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def check_glb(data, report):
    magic, version, size, length, kind = unpack_from('<4sIII4s', data)
    assert (magic, version, size, kind) == (b'glTF', 2, len(data), b'JSON')
    asset = json.loads(data[20:20 + length])
    positions = asset['accessors'][asset['meshes'][0]['primitives'][0]['attributes']['POSITION']]
    assert positions['count'] == 3 * sum(part['triangles'] for part in report['parts'])
    assert positions['type'] == 'VEC3' and positions['componentType'] == 5126
    begin = 20 + length
    assert unpack_from('<I4s', data, begin) == (positions['count'] * 12, b'BIN\0')
    assert begin + 8 + positions['count'] * 12 == len(data)
    # The GLB has a Y-up frame and contains the housing, without the aperture.
    lo, hi = report['bounds']['min'], report['bounds']['max']
    for i in range(begin + 8, len(data), 12):
        x, z, minus_y = unpack_from('<fff', data, i)
        assert all(a - 1e-6 <= v <= b + 1e-6 for a, v, b in zip(lo, (x, -minus_y, z), hi))


def run(page, url):
    q = page.locator
    page.set_default_timeout(20000)
    choosers = []
    page.on('filechooser', lambda f: choosers.append(f))

    def download(selector, suffix):
        with page.expect_download() as pending:
            q(selector).click()
        item = pending.value
        assert item.suggested_filename.lower().endswith(suffix)
        return item.path().read_bytes()

    def report():
        expect(q('#bi-name')).to_be_visible()
        expect(q('#bi-alert')).not_to_be_visible()
        data = json.loads(download('#bi-report', '.json'))
        assert data['format'] == 'open-ambilight/fixture-study/1'
        assert data['name'].endswith(q('#bi-name').inner_text())
        assert q('#bi-source').inner_text().startswith(data['mode'])
        return data

    def exchange():
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def project():
        with ZipFile(BytesIO(download('#fe-zip', '.zip'))) as archive:
            return json.loads(archive.read('show.json'))

    def review():
        q('#fe-file').set_input_files(dict(name='Tour.mvr', mimeType='application/zip', buffer=plot))
        expect(q('#mi-inspect')).to_contain_text('7 fixture models')
        expect(q('#mi-use')).to_be_checked()
        expect(q('#mi-detail')).to_contain_text('192 eligible')
        q('[data-mi=both]').click()
        expect(q('#mi-summary')).to_contain_text('400 fixtures with 400 · 0 disabled')

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes · 21 set pieces · 32 cues',
                                             timeout=30000)
    before = project()
    plot = download('#fe-mvr', '.mvr')
    with ZipFile(BytesIO(plot)) as archive:
        names = [name for name in archive.namelist() if name.lower().endswith('.gdtf')]
        assert len(names) == 7
        rivale, = (name for name in names if 'Rivale' in name)
        profile = archive.read(rivale)
    q('#fe-inspect').click()
    expect(q('#bi-mode option')).to_have_count(7)
    expect(q('#bi-name')).to_contain_text('Rivale')
    original = report()
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for selector in ('#bi', '#dialog'):
            assert q(selector).evaluate('e => e.scrollWidth <= e.clientWidth + 1'), (width, selector)
    expect(q('#bi-canvas')).to_be_visible()
    assert q('#bi-canvas').evaluate("c => c.getContext('webgl2').getError()") == 0
    q('#bi-home').click()
    rest = report()
    assert rest['pan'] == rest['tilt'] == 0
    assert rest['pose']['fixed'] == rest['pose']['tilt'] == rest['pose']['pan']
    flat = download('#bi-glb', '.glb')
    check_glb(flat, rest)
    q('#bi-run').click()
    expect(q('#bi-run')).to_have_attribute('aria-pressed', 'true')
    expect(q('#bi-val-tilt')).not_to_have_text('0°')
    q('#bi-run').click()
    q('#bi [data-view=front]').click()
    q('#bi [data-part=tilt]').click()
    expect(q('#bi [data-part=tilt]')).to_have_attribute('aria-pressed', 'true')
    q('#bi-light').click()
    expect(q('#bi-light')).to_have_attribute('aria-pressed', 'false')
    for key, value in [('pan', '90'), ('tilt', '60'), ('spread', '75')]:
        q('#bi-' + key).fill(value)
    aimed = report()
    assert aimed['pan'] == 90 and aimed['tilt'] == 60
    for actual, target in zip(aimed['beams'][0]['direction'], (math.sqrt(.75), 0, -.5)):
        assert math.isclose(actual, target, abs_tol=1e-6), aimed['beams']
    turned = download('#bi-glb', '.glb')
    assert flat != turned
    check_glb(turned, aimed)
    q('#bi-reset').click()
    assert report() == original

    # Verify every mode and quantity, including static housings.
    for i, count in enumerate((96, 48, 24, 24, 128, 48, 32)):
        q('#bi-mode').select_option(value=str(i))
        expect(q('#bi-source')).to_contain_text(f'· {count} fixtures')
        model = report()
        assert model['parts'] and all(p['source'] == 'glb' for p in model['parts'])
        assert q('#bi-pan').is_enabled() == (i < 4)
        for key in ('tilt', 'run'):
            # The X4 Bar also provides independent tilt.
            assert q('#bi-' + key).is_enabled() == (i < 4 or i == 5)
        if i < 4:
            assert {p['joint'] for p in model['parts']} == {'fixed', 'pan', 'tilt'}
            assert len(model['beams']) == 1
        check_glb(download('#bi-glb', '.glb'), model)
    q('#bi-back').click()

    # Check the entire project after applying one proposal and undoing it.
    q('#fe-inspect').click()
    q('#bi-target').select_option(value='5')
    q('#bi-cue').select_option(value='12')
    q('#bi-pan').fill('90')
    for tilt in ('-91', '135'):
        q('#bi-tilt').fill(tilt)
        expect(q('#bi-assist')).to_be_disabled()
    q('#bi-tilt').fill('60')
    q('#bi-assist').click()
    expect(q('#sa-lines')).to_have_value('cue 12 focus fixtures 5 pan 90 tilt 60')
    q('#sa-review').click()
    q('#sa-apply').click()
    if q('#dialog').is_visible():
        q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    exchange()
    # The proposal must change only this aim and its field-level source.
    expected = deepcopy(before)
    cue = expected['cues'][11]
    cue['focus'][before['fixtures'][4]['id']] = {'pan': 90, 'tilt': 60}
    cue['program'].setdefault('fields', {})['focus'] = 'assistant'
    assert project() == expected
    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert project() == before

    # The standalone file and the embedded source must give the same study.
    assert not choosers
    with page.expect_file_chooser() as opened:
        q('#fe-gdtf-view').click()
    opened.value.set_files(dict(name=rivale, mimeType='application/zip', buffer=profile))
    expect(q('#bi-mode option')).to_have_count(1)
    assert report() == original
    expect(q('#bi-assist')).to_be_hidden()
    # Failed reads must disable both exports and allow recovery within the inspector.
    q('#bi-file').set_input_files(dict(name='Truncated.gdtf', mimeType='application/zip', buffer=profile[:5]))
    expect(q('#bi-alert')).to_be_visible()
    expect(q('#bi-alert')).not_to_contain_text('Reading fixture')
    expect(q('#bi-report')).to_be_disabled()
    expect(q('#bi-glb')).to_be_disabled()
    q('#bi-file').set_input_files(dict(name=rivale, mimeType='application/zip', buffer=profile))
    assert report() == original
    q('#bi-back').click()
    review()
    q('#mi-inspect').click()
    expect(q('#bi-mode option')).to_have_count(7)
    assert report() == original
    q('#bi-back').click()
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    expect(q('#stage-gpu')).to_be_visible()
    q('button.graphics').click()
    expect(q('#gpu-status')).to_contain_text('192 modeled fixtures')
    assert q('#stage-gpu').evaluate("c => c.getContext('webgl2').getError()") == 0
    q('button.graphics').click()
    exchange()
    q('#fe-attached').click()
    expect(q('#bi-mode option')).to_have_count(4)
    assert report() == original
    q('#bi-back').click()
    review()
    q('#mi-use').uncheck()
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    expect(q('#fe-attached')).to_have_count(0)
    # Reopen the source after an opt-out. Keep the whole show intact.
    saved = project()
    review()
    expect(q('#mi-link')).to_contain_text('192')
    q('#mi-link').click()
    expect(q('#dialog')).to_be_hidden()
    exchange()
    assert project() == saved
    q('#fe-unlink').click()
    expect(q('#fe-attached')).to_have_count(0)
    assert project() == saved
    assert len(choosers) == 1


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = br.new_page(reduced_motion='reduce', service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text)
                if 'Detailed fixture bodies unavailable' in m.text or 'GL_INVALID' in m.text else None)

        def read_only(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            if 'static.cloudflareinsights.com' in route.request.url:
                return route.abort()
            route.continue_()

        page.route('**/*', read_only)
        run(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5284/')
        assert not errors, errors
        br.close()
        print('Pass · 400 fixtures, 7 GDTFs, posed GLB/JSON, Assistant focus and Undo, '
              '192 modeled heads, session opt-out, four viewports')
