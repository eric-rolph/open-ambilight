"""Exercise MVR exchange using a generated rig or a permitted local test plot."""
import argparse
import io
import json
from pathlib import Path
import struct
import subprocess
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
parser.add_argument('--plot', '--ma-demo', type=Path, help='Authorized local MVR with GLB scenery and an independent first fixture')
parser.add_argument('--breaks', action='store_true', help='Generate a two-break fixture for a shared mount revision')
parser.add_argument('--capture', type=Path, help='Optional local directory for Studio screenshots')
args = parser.parse_args()
base = args.base.rstrip('/') + '/'
if args.plot and urlsplit(base).hostname not in ('127.0.0.1', '::1'):
    parser.error('Local plots are restricted to a loopback preview.')
if args.plot and args.breaks:
    parser.error('Choose either a local plot or the generated two-break fixture.')
if args.capture:
    args.capture.mkdir(parents=True, exist_ok=True)
scene = 'GeneralSceneDescription.xml'


def archive(files):
    buf = io.BytesIO()
    with ZipFile(buf, 'w', compression=ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(name, content)
    return buf.getvalue()


def sample(x):
    extra = ('''<DMXChannel DMXBreak="2" Offset="1" Geometry="Body"><LogicalChannel Attribute="ColorAdd_R">
        <ChannelFunction Attribute="ColorAdd_R"/></LogicalChannel></DMXChannel>''' if args.breaks else '')
    second = '<Address break="1">7.1</Address>' if args.breaks else ''
    profile = archive({'description.xml': f"""<GDTF DataVersion="1.2"><FixtureType Manufacturer="Studio" Name="Test">
        <Geometries><Geometry Name="Body"/></Geometries><DMXModes><DMXMode Name="Basic" Geometry="Body">
        <DMXChannels><DMXChannel Offset="1" Geometry="Body"><LogicalChannel Attribute="Dimmer">
        <ChannelFunction Attribute="Dimmer"/></LogicalChannel></DMXChannel>{extra}</DMXChannels></DMXMode>
        </DMXModes></FixtureType></GDTF>"""})
    xml = f"""<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer><ChildList>
        <Fixture name="Lamp" uuid="00000000-0000-0000-0000-0000000000AD">
        <Matrix>{{1,0,0}}{{0,1,0}}{{0,0,1}}{{{x},0,4000}}</Matrix>
        <GDTFSpec>Basic.gdtf</GDTFSpec><GDTFMode>Basic</GDTFMode><FixtureID>1</FixtureID>
        <Addresses>{second}<Address break="0">513</Address></Addresses></Fixture>
        <SceneObject name="Deck" uuid="a55ac248-066c-415c-bb9a-c26c704bc2cc">
        <Geometries><Geometry3D fileName="deck.glb"/></Geometries></SceneObject>
        </ChildList></Layer></Layers></Scene></GeneralSceneDescription>"""
    mesh = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
            'meshes': [{'primitives': [{'attributes': {'POSITION': 0}}]}],
            'buffers': [{'byteLength': 36}], 'bufferViews': [{'buffer': 0, 'byteLength': 36}],
            'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3',
                           'min': [0, 0, -3], 'max': [4, 0, 0]}]}
    data = json.dumps(mesh).encode()
    data += b' ' * (-len(data) % 4)
    glb = (struct.pack('<4sIII4s', b'glTF', 2, 64+len(data), len(data), b'JSON') + data +
           struct.pack('<I4s9f', 36, b'BIN\0', 0, 0, 0, 4, 0, 0, 0, 0, -3))
    return archive({scene: xml, 'Basic.gdtf': profile, 'deck.glb': glb})


def plots():
    if not args.plot:
        count = 2 if args.breaks else 1
        return sample(0), sample(250), count, 1, count
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run(['node', 'node_modules/jiti/lib/jiti-cli.mjs', 'scripts/check_mvr.ts',
                             str(args.plot.resolve()), '--browser-test'], cwd=root, stdout=subprocess.PIPE,
                            check=True, timeout=90)
    header, revised = result.stdout.split(b'\n', 1)
    count, objects, moved = json.loads(header)
    return args.plot.read_bytes(), revised, count, objects, moved


def inspect(page):
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(error.stack))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        if req.url.startswith(base) and req.method in ('GET', 'HEAD'):
            route.continue_()
        else:
            route.abort()

    page.route('**/*', restrict)
    page.set_default_timeout(15000)
    q = page.locator
    page.goto(base+'?show=nightfall&mix=redrocks', wait_until='domcontentloaded', timeout=30000)
    original, revision, count, objects, moved = plots()
    name = args.plot.name if args.plot else 'Study.mvr'

    def review(buf):
        q('[data-act=files]:visible').first.click()
        with page.expect_file_chooser() as chooser:
            q('#dialog [data-act=importMvr]').click()
        chooser.value.set_files({'name': name, 'mimeType': 'application/zip', 'buffer': buf})
        expect(q('#mi-apply')).to_be_enabled()
        expect(q('[data-mi=both]')).to_have_attribute('aria-pressed', 'true')

    def save():
        q('button.project').click()
        with page.expect_download() as file:
            q('#dialog [data-act=save]').click()
        result = json.loads(file.value.path().read_text(encoding='utf-8-sig'))
        page.keyboard.press('Escape')
        return result

    def capture(key):
        if args.capture:
            if key == 'stage':
                page.screenshot(path=args.capture/'stage.png')
            else:
                q('#dialog').screenshot(path=args.capture/(key+'.png'))

    before = save()
    review(original)
    print(q('#mi-summary').inner_text())
    if args.breaks:
        expect(q('#mi-body > .mi-title')).to_contain_text('1 fixture · 2 patch rows')
    expect(q('#mi-targets')).to_contain_text('Transfer rig')
    for w, h in [(320, 640), (390, 844), (768, 890), (1440, 920)]:
        page.set_viewport_size({'width': w, 'height': h})
        for key in ('#dialog', '#mi-body', '#mi-drawing', '#mi-list'):
            assert q(key).evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (key, w)
    capture('review')
    for angle in ['front', 'plan', 'iso']:
        q(f'[data-angle={angle}]').click()
        expect(q(f'[data-angle={angle}]')).to_have_attribute('aria-pressed', 'true')
    q('[data-mi=rig]').click()
    expect(q('#mi-fixtures')).to_be_visible()
    q('[data-mi=set]').click()
    expect(q('#mi-targets')).to_be_hidden()
    q('#mi-all').click()
    expect(q('#mi-apply')).to_be_disabled()
    q('[data-group]').first.check()
    expect(q('#mi-apply')).to_be_enabled()
    q('#mi-append').check()
    expect(q('#mi-summary')).to_contain_text('Adds')
    q('#dialog footer [data-act=close]').click()
    assert save() == before
    review(original)
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    first = save()
    assert len(first['fixtures']) == count and len(first['set']) == objects
    assert all(not f['enabled'] for f in first['fixtures'])
    if args.breaks:
        assert [f['dmxUniverse'] for f in first['fixtures']] == [2, 7]
    triangles = sum(len(p['mesh']['indices'])//3 for p in first['set'])
    assert 0 < triangles <= 24000
    capture('stage')
    review(revision)
    q('[data-mi=xyz]').click()
    suffix = '' if moved == 1 else 's'
    expect(q('#mi-summary')).to_contain_text(f'{count} UUIDs matched · {moved} position{suffix} changed')
    expect(q('#mi-fixtures small')).to_have_text(['X +250 mm'] * moved)
    capture('xyz')
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    second = save()
    for row in range(moved):
        x = second['fixtures'][row]['x']
        assert abs((x-first['fixtures'][row]['x'])*first['venue']['width']-.25) < 1e-7
        second['fixtures'][row]['x'] = first['fixtures'][row]['x']
    assert first == second, 'Update changed more than the shared mount'
    q('[data-act=files]:visible').first.click()
    q('#dialog [data-act=reviseMvr]').click()
    expect(q('#mr-changes')).to_be_enabled()
    if args.breaks:
        expect(q('#mr-summary')).to_contain_text('1 fixture · 2 patch rows')
    for w, h in [(320, 640), (768, 890), (1440, 920)]:
        page.set_viewport_size({'width': w, 'height': h})
        assert q('#dialog').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    with page.expect_download() as diff:
        q('#mr-changes').click()
    report = json.loads(diff.value.path().read_text(encoding='utf-8'))
    assert set(report) == {'format', 'coordinates', 'edits'}
    assert len(report['edits']) == 1 and set(report['edits'][0]) == {'uuid', 'worldPositionMm'}
    if not args.plot:
        assert abs(report['edits'][0]['worldPositionMm'][0]-250) < 1e-6
    with page.expect_download() as full:
        q('#mr-download').click()
    with ZipFile(full.value.path()) as out, ZipFile(io.BytesIO(original)) as source:
        assert all(out.read(k) == source.read(k) for k in source.namelist() if k != scene)
        if args.breaks:
            assert out.read(scene).count(b'<Fixture ') == 1
            assert b'<Address break="1">7.1</Address><Address break="0">513</Address>' in out.read(scene)
    page.keyboard.press('Escape')
    q('#undo').click()
    assert save() == first
    q('#undo').click()
    assert save() == before
    q('button.project').click()
    q('#dialog [data-act=tour]').first.click()
    q('#tr-file').set_input_files({'name': name, 'mimeType': 'application/zip', 'buffer': original})
    expect(q('#tr-target')).to_have_text(f'Destination · {count}')
    with page.expect_download() as mapping:
        q('#tr-mapfile').click()
    destination = json.loads(mapping.value.path().read_text(encoding='utf-8-sig'))['destination']
    assert destination['set'] == first['set']
    assert len(destination['fixtures']) == count
    q('#tr-close').click()
    assert save() == before
    q('#redo').click()
    assert save() == first
    assert not errors and not writes, (errors, writes)
    print(f'{count} matched, {moved} rows moved 250 mm, {objects} objects, {triangles} triangles. '
          'Cancel, undo, redo, changes-only JSON, full archive, layout and network isolation passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        inspect(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'))
    finally:
        browser.close()
