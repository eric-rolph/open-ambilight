"""Local or deployed Chrome rehearsal. All inputs come from this demo, no vendor files or hardware."""
import json
import re
import sys
from io import BytesIO
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from playwright.sync_api import expect, sync_playwright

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
        return {'name': result.suggested_filename, 'mimeType': 'application/octet-stream',
                    'buffer': result.path().read_bytes()}

    def exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(payload):
        q('#fe-file').set_input_files(payload)

    page.goto(base + '?show=nightfall&mix=redrocks&panel=exchange&at=42', wait_until='domcontentloaded')
    expect(q('#fe-summary')).to_contain_text('7 profiles · 40,440', timeout=25000)
    expect(q('#fe-limit')).to_contain_text('696')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes · 33 set pieces · 32 cues')
    for width in [320, 390, 1280, 1440]:
        page.set_viewport_size({'width': width, 'height': 920})
        for tab in [1, 2, 3, 0]:
            q(f'[data-fe-tab="{tab}"]').click()
            assert q('#fe').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (width, tab)
        assert q('#fe-profiles .fe-grid').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
        assert q('#fe-profiles td:nth-child(2)').evaluate_all(
            'cells => cells.every(el => el.scrollWidth <= el.clientWidth + 1)'), width
    search = q('#ef-query')
    for term, target in [('tour.show','native'), ('Eos','eos'), ('venue.vwx','native'), ('stage.blend','mounts'),
                         ('video.toe','native'), ('xLights','xsq'), ('sequence.fseq','frames'),
                         ('grandMA3','ma3'), ('Vectorworks','mvr'), ('TouchDesigner','td'),
                         ('Review.native.zip', 'native'), ('.GDTF','gdtf-view')]:
        search.fill(term)
        search.press('Enter')
        expect(q('#fe-' + target)).to_be_focused()
        expect(q('.ef-match')).to_be_visible()
        if target == 'native':
            expect(q('#np-open')).to_be_visible()
            expect(q('#fe-native')).to_have_attribute('aria-pressed', 'true')
        else:
            expect(q('.np')).to_have_count(0)
    search.fill('tour.show')
    search.press('ArrowDown')
    expect(q('.ef-hit').first).to_be_focused()
    page.keyboard.press('ArrowDown')
    expect(q('.ef-hit').nth(1)).to_be_focused()
    page.keyboard.press('ArrowUp')
    page.keyboard.press('Escape')
    expect(search).to_be_focused()
    expect(search).to_have_value('')
    search.fill('unrecognized.unknown')
    expect(q('.ef-list')).to_contain_text('No matching format')
    search.press('Escape')
    expect(search).to_have_value('')
    expect(q('#dialog')).to_be_visible()
    profile = download('p0')
    plot = download('mvr')
    pack = download('zip')
    with ZipFile(BytesIO(pack['buffer'])) as archive:
        assert archive.testzip() is None
        assert archive.read('lighting/rig.mvr') == plot['buffer']
        assert archive.read('lighting/mounts.glb')[:4] == b'glTF'
    with ZipFile(BytesIO(plot['buffer'])) as archive:
        assert archive.testzip() is None
        assert sum(n.endswith('.gdtf') for n in archive.namelist()) == 7
        assert sum(n.endswith('.glb') for n in archive.namelist()) == 33
        scene = ET.fromstring(archive.read('GeneralSceneDescription.xml'))
        objects = {obj.get('uuid') for obj in scene.findall('.//SceneObject')}
        assert len(objects) == 33 and None not in objects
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
    review({'name': 'plot.vwx', 'mimeType': 'application/octet-stream', 'buffer': b'unsupported'})
    expect(q('.np')).to_contain_text('Vectorworks Spotlight')
    expect(q('.np')).to_contain_text('Extension only')
    expect(q('#np-attach')).to_contain_text('Pair MVR')
    expect(q('#np-save')).to_have_count(0)
    expect(q('#fe-apply')).to_have_count(0)
    review(plot)
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 0 to update')
    expect(q('#mi-apply')).to_be_disabled()
    q('[data-mi=both]').click()
    expect(q('#mi-summary')).to_contain_text('400 fixtures with 400')
    expect(q('#mi-summary')).to_contain_text('33 objects')
    expect(q('#mi-apply')).to_be_enabled()
    exchange()
    review(profile)
    expect(q('#dialog')).to_contain_text(re.compile(r'OA [0-9a-f]{8} Rivale Profile'))
    expect(q('#profileEnable')).not_to_be_checked()
    exchange()
    review(pack)
    expect(q('#pkg-result')).to_contain_text('400 fixtures · 32 cues')
    expect(q('#pkg-result')).to_contain_text('12 FX · 33 objects')
    expect(q('#pkg-apply')).to_be_enabled()
    q('#pkg-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    expect(q('#fe-summary')).to_contain_text('7 profiles · 40,440')

    # A CAD program can change IDs' spelling and strip all private data.
    name = 'GeneralSceneDescription.xml'
    buf = BytesIO()
    with ZipFile(BytesIO(plot['buffer'])) as source, ZipFile(buf, 'w', ZIP_DEFLATED) as revised:
        root = ET.fromstring(source.read(name))
        root.remove(root.find('UserData'))
        for f in root.findall('.//Fixture'):
            f.set('uuid', f.get('uuid').upper())
            for field in ['FixtureIDNumeric', 'Function']:
                f.remove(f.find(field))
        f = root.find('.//Fixture')
        uuid = f.get('uuid').lower()
        f.set('name', 'Upstage special')
        f.find('Addresses/Address').text = '51713'
        m = f.find('Matrix')
        x, y, z = m.text.split('{')[-1][:-1].split(',')
        m.text = '{0,0,-1}{0,1,0}{1,0,0}{' + str(float(x)+250) + ',' + y + ',' + z + '}'
        revised.writestr(name, ET.tostring(root, encoding='utf-8'))
        for entry in source.namelist():
            if entry != name:
                revised.writestr(entry, source.read(entry))
    cad = {**plot, 'buffer': buf.getvalue()}
    review(cad)
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 1 to update · 2 edits excluded')
    for width in [320, 390, 1280, 1440]:
        page.set_viewport_size({'width': width, 'height': 920})
        assert q('#mi-body').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
    q('#mi-compare').click()
    expect(q('#mc-state')).to_contain_text('1 repatched · 1 moved · 1 reoriented')
    expect(q('#mc-state')).to_contain_text('399 with only ID or filename changes')
    expect(q('#mc-filter')).to_have_value('2')
    expect(q('#mc-list')).to_contain_text('Upstage special')
    with page.expect_download() as result:
        q('#mc-csv').click()
    assert 'Upstage special' in result.value.path().read_text(encoding='utf-8')
    q('#mc-back').click()
    expect(q('#mi-compare')).to_be_focused()
    expect(q('#mi-fixtures')).to_contain_text('Roll 0° → 90°')
    expect(q('#mi-fixtures')).to_contain_text('X +250 mm')
    q('[data-row="0"]').uncheck()
    expect(q('#mi-apply')).to_be_disabled()
    expect(q('#mi-summary')).to_contain_text('0 to update · 4 edits excluded')
    q('#mi-compare').click()
    expect(q('#mc-state')).to_contain_text('1 repatched')
    expect(q('#mc-pick')).to_be_hidden()
    page.keyboard.press('Escape')
    expect(q('#mi-compare')).to_be_focused()
    expect(q('[data-row="0"]')).not_to_be_checked()
    expect(q('#mi-apply')).to_be_disabled()
    page.keyboard.press('Escape')
    page.keyboard.press('/')
    q('.sm-search input').fill('compare MVR')
    q('.sm-search input').press('Enter')
    q('#mc-file').set_input_files(cad)
    expect(q('#mc-state')).to_contain_text('1 repatched')
    q('#mc-revise').click()
    expect(q('#mi-cad')).to_be_visible()
    expect(q('[data-mi=both]')).to_have_count(0)
    expect(q('#mi-fixtures')).to_contain_text('X +250 mm')
    q('[data-row="0"]').uncheck()
    q('#mi-toggle').click()
    q('input[data-cad=name]').check()
    q('input[data-cad=patch]').check()
    expect(q('#mi-summary')).to_contain_text('0 edits excluded')
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    with ZipFile(BytesIO(download('mvr')['buffer'])) as saved:
        after = ET.fromstring(saved.read(name))
        first = after.find('.//Fixture')
        assert first.get('name') == 'Upstage special'
        assert first.findtext('Addresses/Address') == '51713'
        assert first.get('uuid').lower() == uuid
        assert first.findtext('Function') == 'truss'
        assert json.loads(after.findtext('UserData/Data'))['units'][uuid]['enabled'] is False
        assert len(after.findall('.//Fixture')) == 400 and len(after.findall('.//SceneObject')) == 33
        assert {obj.get('uuid') for obj in after.findall('.//SceneObject')} == objects
    expect(q('.fe-summary')).to_contain_text('32 cues')
    review(cad)
    expect(q('#mi-summary')).to_contain_text('0 to update')
    expect(q('#mi-apply')).to_be_disabled()
    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert download('mvr')['buffer'] == plot['buffer']
    # A separate conventional desk exercise. Verify round trip and reject wrapped addresses.
    q('[data-fe-tab="1"]').click()
    asc = {'name': 'desk.asc', 'mimeType': 'text/plain',
               'buffer': b'Ident 3:0\r\nPatch 1 1<1@HFF 2<513@100\r\nCue 1\r\nUp 1\r\nChan 1@H80 2@HFF\r\nEnddata\r\n'}
    review({**asc, 'buffer': asc['buffer'].replace(b'<513', b'<-513')})
    expect(q('.fe-error')).to_be_visible()
    expect(q('#fe-apply')).to_have_count(0)
    review(asc)
    expect(q('.fe-status').first).to_contain_text('2 patched dimmers')
    q('#fe-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    exchange()
    q('[data-fe-tab="1"]').click()
    copy = download('save-asc')
    assert b'1@H80' in copy['buffer'] and b'2<513@100' in copy['buffer']
    review(copy)
    expect(q('.fe-status').first).to_contain_text('2 patched dimmers')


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
    print('Pass · 400 fixtures, MVR, GDTF, SVG, production ZIP, CAD changes and undo, ASC, rejection and four viewports')
