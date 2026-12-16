"""Rehearse Studio call sheets, production recovery and AVC copies without vendor or model access."""
import csv
from io import BytesIO, StringIO
import json
import sys
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect

AVC = b'''<Composition uniqueId="54321" numDecks="1" currentDeckIndex="0">
<versionInfo name="Resolume Avenue" majorVersion="7"/><CompositionInfo name="Rehearsal"/>
<Deck uniqueId="735" deckIndex="0" numLayers="2" numColumns="2">
<Params><Param name="Name" value="Front"/></Params>
<Column uniqueId="300" columnIndex="0"><Params><Param name="Name" value="Glacier"/></Params></Column>
<Column uniqueId="301" columnIndex="1"><Params><Param name="Name" value="Red drop"/></Params></Column>
<Clip layerIndex="0" columnIndex="0" uniqueId="500"><Params><Param name="Name" T="STRING" value="Blue"/></Params>
<VideoTrack><PrimarySource><VideoSource><RenderPass type="Metaballs" baseType="Generator"><Params>
<ParamRange name="Radius" T="DOUBLE" value="0.5"><PhaseSourceStatic/></ParamRange>
</Params></RenderPass></VideoSource></PrimarySource></VideoTrack></Clip>
<Clip layerIndex="1" columnIndex="1"><Params><Param name="Name" value="Fire"/></Params></Clip>
<Unknown keep="Glacier"/></Deck></Composition>'''


def run(page, base):
    q = page.locator
    page.set_default_timeout(16000)

    def download(button):
        with page.expect_download() as pending:
            q(button).click()
        return pending.value.path().read_bytes()

    def exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(name, data):
        q('#fe-file').set_input_files(dict(name=name, mimeType='application/octet-stream', buffer=data))

    page.goto(base.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&video=plan&at=42',
              wait_until='domcontentloaded')
    expect(q('#vj-inventory')).to_contain_text('8 directions', timeout=25000)
    expect(q('.fe-summary')).to_contain_text('400 fixtures')
    expect(q('#vj-copy')).not_to_be_visible()
    q('[data-col="2"]').click()
    q('#vj-score').click()
    expect(q('#vj-pin')).to_have_text('Unlock')
    expect(q('#vj-feedback')).to_contain_text('holds')
    planned = download('#vj-csv')
    rows = list(csv.DictReader(StringIO(planned.decode('utf-8-sig'))))
    assert len(rows) == 32 and rows[0]['Column'] == '2' and any(r['Video'] == 'Hold' for r in rows)
    q('#vj-hold').click()
    q('#vj-undo').click()
    assert download('#vj-csv') == planned
    q('#vj-ai').click()
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for selector in ('#fe', '.vj-review', '#vj-columns', '#vj-cues'):
            assert q(selector).evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (width, selector)
    q('#vj-back').click()
    review('wrong.csv', planned.replace(b'First light', b'Another song'))
    expect(q('#fe-diff .fe-error')).to_be_visible()
    expect(q('#fe-apply')).not_to_be_visible()
    review('planned.csv', planned)
    expect(q('#fe-diff')).to_contain_text('32 matched')
    q('#fe-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    archive = download('#fe-zip')
    with ZipFile(BytesIO(archive)) as z:
        assert z.read('video/calls.csv') == planned
        assert len(json.loads(z.read('show.json'))['fixtures']) == 400
    review('rehearsal.production.zip', archive)
    q('#pkg-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    review('reopened.csv', planned)
    expect(q('#fe-diff')).to_contain_text('32 matched · 0 changed')
    review('rehearsal.avc', AVC)
    expect(q('#vj-inventory')).to_contain_text('2 columns · 2 clips')
    expect(q('#vj-pin')).to_have_text('Unlock')
    assert download('#vj-copy') == AVC
    q('[data-col="1"]').click()
    q('.vj-unit summary').first.click()
    q('[data-label="1"]').fill('Gold & ice')
    q('[data-label="1"]').press('Tab')
    saved = download('#vj-copy')
    assert saved == AVC.replace(b'value="Glacier"', b'value="Gold &amp; ice"')
    name = q('[data-clip$="/name"]')
    name.fill('Moon & stars')
    name.press('Tab')
    radius = q('[data-clip$="/Radius"]')
    radius.fill('2')
    radius.press('Tab')
    expect(radius).to_have_value('0.5')
    radius.fill('0.625')
    radius.press('Tab')
    assert download('#vj-copy') == saved.replace(b'Blue', b'Moon &amp; stars').replace(b'0.5', b'0.625')
    q('#vj-undo').click()
    assert download('#vj-copy') == saved.replace(b'Blue', b'Moon &amp; stars')
    q('#vj-undo').click()
    assert download('#vj-copy') == saved
    q('#vj-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    review('return.avc', saved)
    expect(q('[data-q="0"]')).to_contain_text('01 Gold & ice')
    expect(q('#vj-count')).to_contain_text('0 cue changes')
    assert download('#vj-copy') == saved


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(reduced_motion='reduce', service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        def offline(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            if 'static.cloudflareinsights.com' in route.request.url:
                return route.abort()
            route.continue_()

        page.route('**/*', offline)
        run(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5284/')
        assert not errors, errors
        browser.close()
        print('Pass · 32 cues, 400 fixtures, holds, undo, call sheets, recovery, AVC returns, four viewports')
