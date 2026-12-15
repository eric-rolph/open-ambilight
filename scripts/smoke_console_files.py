"""Browser rehearsal for grandMA2 mount edits and Signals Max files, using generated inputs only."""
import json
import sys
from io import BytesIO
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def layer(offset):
    units = []
    for i in range(400):
        x = i % 20 - 10 + offset
        units.append(
            f'<Fixture index="{i}" name="Spot {i}" fixture_id="{101 + i}">'
            '<FixtureType name="Test"><No>2</No></FixtureType><SubFixture index="0">'
            f'<Patch><Address>{1 + 16 * i}</Address></Patch><AbsolutePosition>'
            f'<Location x="{x:g}" y="{i // 20 - 10}" z="8.50"/>'
            '<Rotation x="90" y="0" z="0"/></AbsolutePosition></SubFixture></Fixture>'
        )
    xml = [
        '\ufeff<?xml version="1.0" encoding="utf-8"?>',
        '<MA major_vers="3" minor_vers="9" stream_vers="60" xmlns="http://schemas.malighting.de/grandma2/xml/MA">',
        '<Info showfile="Test &amp; rehearsal"/><Layer index="1" name="Côté cour">',
        *units,
        '</Layer></MA>',
    ]
    return '\r\n'.join(xml).encode('utf-8')


def run(page, base):
    q = page.locator
    page.set_default_timeout(16000)

    def exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(name, data):
        q('#fe-file').set_input_files(dict(name=name, mimeType='application/octet-stream', buffer=data))

    def download(selector):
        with page.expect_download() as pending:
            q(selector).click()
        return pending.value.path().read_bytes()

    def apply():
        q('#fe-apply').click()
        expect(q('#dialog')).not_to_be_visible()
        exchange()

    def check_reference():
        with ZipFile(BytesIO(download('#fe-zip'))) as archive:
            show = json.loads(archive.read('show.json'))
        assert show['master'] == 0 and len(show['fixtures']) == 400
        assert all(f['enabled'] is False and f['watts'] == 0 for f in show['fixtures'])

    page.goto(base.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures', timeout=25000)
    original, moved = layer(0), layer(0.25)
    review('reference.xml', original)
    expect(q('#fe-diff')).to_contain_text('disabled placeholders')
    expect(q('#fe-apply')).to_have_text('Open reference rig')
    apply()
    check_reference()
    # A different layer must not be identified by fixture numbers alone.
    review('unrelated.xml', moved.replace(b'Spot 399', b'Other 399'))
    expect(q('#fe-apply')).to_have_text('Open reference rig')
    expect(q('#fe-copy')).to_have_count(0)
    review('moved.xml', moved)
    expect(q('#fe-diff')).to_contain_text('400 matched · 400 changed')
    assert download('#fe-copy') == original
    apply()
    check_reference()
    review('reference.xml', original)
    expect(q('#fe-diff')).to_contain_text('400 matched · 400 changed')
    saved = download('#fe-copy')
    assert saved == moved  # includes original metadata, address, rotation, BOM and line endings
    review('returned.xml', saved)
    expect(q('#fe-diff')).to_contain_text('400 matched · 0 changed')
    expect(q('#fe-apply')).to_be_disabled()

    exchange()
    q('[data-fe-tab="3"]').click()
    q('#fe [data-act=signals]').click()
    patch = json.loads(download('#sig-max'))
    q('#sig-close').click()

    def mapping(p):
        return next(b['box'] for b in p['patcher']['boxes'] if b['box'].get('varname') == 'oa_1_output')

    # Emulate a Max user editing just one scale object, then verify the resulting route in Studio.
    output = mapping(patch)
    changed = 'scale 0. 1. 7. 87.'
    assert output['text'] != changed
    output['text'] = changed
    exchange()
    review('edited.maxpat', json.dumps(patch).encode('utf-8'))
    q('#fe-signals').click()
    expect(q('#sig-status')).to_contain_text('Max routes loaded in bypass')
    expect(q('#sig-bypass')).to_have_attribute('aria-pressed', 'true')
    expect(q('#sig-low')).to_have_value('7')
    expect(q('#sig-high')).to_have_value('87')
    assert mapping(json.loads(download('#sig-max')))['text'] == changed


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    url = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(reduced_motion='reduce', service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())

        def read_only(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            route.fallback()

        page.route('**/*', read_only)
        run(page, url)
        assert not errors, errors
        browser.close()
        print('Pass · 400 disabled mounts, matching, exact XML copies, Max route edit in bypass and re-export')
