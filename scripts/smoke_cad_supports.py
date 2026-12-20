"""Rehearse a support-only MVR return in a muted, isolated Nightfall browser."""
import argparse
from io import BytesIO
from PIL import Image
from copy import deepcopy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID, uuid5
from xml.etree import ElementTree as ET

from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import revise


def reparent(delivered, support):
    """Keep the mesh and every fixture in world space. Change just the first parent."""
    def edit(root):
        root.remove(root.find('UserData'))
        lighting = root.find("./Scene/Layers/Layer[@name='Lighting']/ChildList")
        scenery = root.find("./Scene/Layers/Layer[@name='Scenery']/ChildList")
        before = [ET.tostring(n) for n in root.iter('Fixture')]
        assert len(before) == 400
        head = lighting.find('Fixture')
        truss, = [n for n in scenery.findall('SceneObject') if n.get('name') == support]
        lighting.remove(head)
        scenery.remove(truss)
        truss.tag = 'Truss'
        truss.set('uuid', truss.get('uuid').upper())
        mesh = truss.find('Geometries/Geometry3D')
        assert mesh.find('Matrix') is None
        mesh.append(deepcopy(truss.find('Matrix')))
        identity = '{1,0,0}{0,1,0}{0,0,1}{0,0,0}'
        truss.find('Matrix').text = identity
        group = ET.Element('GroupObject', name='Touring pod', uuid='07b3984c-3673-45e7-b038-6a992798aab4')
        ET.SubElement(group, 'Matrix').text = identity
        ET.SubElement(group, 'ChildList').append(truss)
        ET.SubElement(truss, 'ChildList').append(head)
        lighting.insert(0, group)
        assert before == [ET.tostring(n) for n in root.iter('Fixture')]
    return revise(delivered, edit)


def run(page, base):
    q = page.locator
    errors, writes = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(25000)
    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded')

    def download(menu, action):
        q(menu).first.click()
        with page.expect_download() as saved:
            q(f'#dialog [data-act={action}]').click()
        content = saved.value.path().read_bytes()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return content

    def save():
        return json.loads(download('button.project', 'save').decode('utf-8-sig'))

    before = save()
    assert len(before['fixtures']) == 400 and len(before['cues']) == 32
    expected = deepcopy(before)
    head = expected['fixtures'][0]['id']
    old, = [p for p in expected['set'] if head in p.get('hung', [])]
    new = next(p for p in expected['set'] if p is not old and p['kind'] == 'truss' and p.get('hung'))
    old['hung'].remove(head)
    new['hung'].append(head)
    namespace = UUID('c8d45c25-46c2-4968-a3b1-9de50b74290a')
    truss_id = str(uuid5(namespace, 'piece/' + new['id']))
    identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
    expected['fixtures'][0].setdefault('mvr', {'sourceId': head})['rigging'] = [
        dict(kind='GroupObject', name='Touring pod', uuid='07b3984c-3673-45e7-b038-6a992798aab4', world=identity),
        dict(kind='Truss', name=new['name'], uuid=truss_id, world=identity),
    ]
    delivery = download('[data-act=files]:visible', 'exportMvr')
    incoming = reparent(delivery, new['name'])
    field = q('[data-cad=hang]')
    choice = q('[data-resolve="0/hang"]')
    apply = q('#mi-apply')

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    def comparison():
        expect(q('#mc-state')).to_contain_text('1 support change', timeout=25000)
        expect(q('#mc-state')).to_contain_text('1 rig change among matches')
        expect(q('#mc-filter option:checked')).to_contain_text('Rig changes')
        expect(q('#mc-list article')).to_have_count(1)
        q('#mc-filter').select_option(label='Support changes · 1')
        expect(q('#mc-list article')).to_have_count(1)
        for piece in (old, new):
            expect(q('#mc-list')).to_contain_text('Support · ' + piece['name'])
        with page.expect_download() as report:
            q('#mc-json').click()
        data = json.loads(report.value.path().read_bytes())
        assert data['totals']['changed'] == 1 and data['totals']['uuid'] == 400
        row = data['rows'][0]
        assert row['changes'] == ['Support'] and row['distanceMm'] == 0
        for side in ('studio', 'returned'):
            support = row[side]['support']
            assert support['verified'] and support['uuid']
            q('#mc-search').fill(support['uuid'])
            expect(q('#mc-list article')).to_have_count(1)
        assert row['studio']['support']['uuid'] != row['returned']['support']['uuid']

    def review(compare=False):
        page.keyboard.press('/')
        search = q('.sm-search input')
        returned = mvr('Returned.mvr', incoming)
        if compare:
            search.fill('compare MVR')
            search.press('Enter')
            q('#mc-file').set_input_files(returned)
            comparison()
            q('#mc-revise').click()
        else:
            search.fill('CAD revision')
            with page.expect_file_chooser() as picker:
                search.press('Enter')
            picker.value.set_files(returned)
        expect(q('#mi-count-hang')).to_have_text('1', timeout=25000)
        expect(field).to_be_enabled()
        expect(field).not_to_be_checked()
        expect(apply).to_be_disabled()
        expect(q('#mi-supports')).to_contain_text('0 of 1 support changes')
        expect(q('#mi-fixtures .mi-unit')).to_have_count(1)
        expect(q('#mi-fixtures .mi-path')).to_contain_text('Touring pod')

    review(compare=True)
    field.check()
    expect(choice).to_be_enabled()
    expect(q('#mi-fixtures')).to_contain_text('Original support unknown')
    expect(choice).to_have_value('')
    expect(apply).to_be_disabled()
    choice.select_option('studio')
    expect(apply).to_be_disabled()
    choice.select_option('returned')
    expect(apply).to_be_enabled()
    expect(q('#mi-supports')).to_contain_text('1 of 1 support changes')
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    assert save() == before, 'Cancelled two-way review changed the show'
    print('PASS unresolved without the original, explicit choice, cancel preserves the entire show.')

    review()
    q('#mi-base').set_input_files(mvr('Original.mvr', delivery))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
    expect(q('#mi-count-hang')).to_have_text('1')
    expect(field).not_to_be_checked()
    expect(apply).to_be_disabled()
    field.check()
    expect(choice).to_be_enabled()
    expect(choice.locator('..')).to_contain_text('CAD only')
    expect(choice).to_have_value('')
    expect(apply).to_be_enabled()
    expect(q('#mi-supports')).to_contain_text('1 of 1 support changes')
    expect(q('#mi-fixtures')).to_contain_text(old['name'])
    expect(q('#mi-fixtures')).to_contain_text(new['name'])
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 1 to update')
    expect(q('#mi-impact')).to_contain_text('No affected cues detected')
    q('#mi-impact').click()
    expect(q('#mi-cue option')).to_have_count(32)
    q('#mi-cue').select_option('main/6')
    q('#mi-start').click()
    expect(q('#mi-delta')).to_have_text('0 of 40,440 shared DMX slots changed', timeout=25000)
    q('#mi-view-stage').click()
    expect(q('#mi-stage-before')).to_be_visible()
    expect(q('#mi-locator')).to_contain_text('Mount position')
    expect(q('#mi-mount-summary')).to_have_text('1 support change')
    q('#mi-mounts summary').press('Enter')
    expect(q('#mi-mount-before')).to_contain_text(old['name'])
    expect(q('#mi-mount-after')).to_contain_text(new['name'])
    expect(q('#mi-mount-before')).to_contain_text('Z 0 mm')
    expect(q('#mi-mount-after')).to_contain_text('Z -11400 mm')
    q('#mi-mounts summary').press('Enter')
    q('#mi-stage-pair').evaluate("el=>el.scrollIntoView({block:'center'})")
    def surface(which):
        # Exclude the two locator rings, which identify each side by color.
        image = q('#mi-stage-' + which).screenshot(style='.mi-stage-surface i {visibility:hidden !important}')
        return Image.open(BytesIO(image)).convert('RGB')
    a, b = surface('before'), surface('after')
    if dest := os.environ.get('STUDIO_SAMPLE_DIR'):
        Path(dest).mkdir(parents=True, exist_ok=True)
        a.save(Path(dest)/"a.png")
        b.save(Path(dest)/"b.png")
    # Compare all stage pixels except the CSS rounded corners, which blend
    # subpixels with different page coordinates at each edge of the grid.
    assert a.size == b.size and a.width > 200 and a.height > 150
    bounds = (8, 8, a.width - 8, a.height - 8)
    assert a.crop(bounds).tobytes() == b.crop(bounds).tobytes(), 'Unchanged world pose rendered differently'
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    expect(q('#mi-delta')).to_have_text('0 of 40,440 shared DMX slots changed')
    q('#mi-impact').click()
    print('PASS support-only review offered all 32 cue checks, matching WebGL views and zero byte differences.')
    q('#mi-compare').click()
    comparison()
    q('#mc-back').click()
    expect(field).to_be_checked()
    expect(choice.locator('..')).to_contain_text('CAD only')
    expect(apply).to_be_enabled()
    print('PASS standalone and nested support comparison, JSON and UUID search, preserved review.')
    for width in (1440, 390):
        page.set_viewport_size({'width': width, 'height': 920})
        for selector in ('#mi-body', '#mi-layout', '#mi-cad', '#mi-list', '#mi-fixtures .mi-unit'):
            el = q(selector)
            assert el.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), (width, selector)
        if dest := os.environ.get('STUDIO_SAMPLE_DIR'):
            Path(dest).mkdir(parents=True, exist_ok=True)
            q('#mi-layout').evaluate("e => e.scrollIntoView({block:'center', behavior:'instant'})")
            q('#mi-layout').screenshot(path=Path(dest) / f'cad-support-{width}.png')
    apply.click()
    expect(q('#dialog')).to_be_hidden()
    assert save() == expected, 'Expected only the first fixture to change support'
    # On a narrow screen the history toolbar is hidden. Use the Tools menu.
    page.keyboard.press('/')
    q('.sm-search input').fill('Undo')
    q('#dialog [data-act=undo]').click()
    expect(q('#dialog')).to_be_hidden()
    assert save() == before, 'Undo did not restore the full production'
    page.set_viewport_size({'width': 1440, 'height': 920})
    q('#redo').click()
    approved = save()
    assert approved == expected, 'Redo changed the approved production'
    assert not errors and not writes, (errors, writes)
    print(f"PASS {old['name']} to {new['name']}, 400 unchanged fixture poses, 32 unchanged cues, "
          'desktop and mobile review, exact undo and redo, zero network writes.')

    # Return to the old local hang so reusing current links cannot pass this test.
    exported = download('[data-act=files]:visible', 'exportMvr')
    q('#undo').click()
    assert save() == before, 'Expected the original hang before reopening the approved plot'
    q('button.project').click()
    with page.expect_file_chooser() as chooser:
        q('#dialog [data-act=open]').click()
    chooser.value.set_files(mvr('Approved.mvr', exported))
    q('[data-mi=both]').click()
    expect(q('[data-mi=both]')).to_have_attribute('aria-pressed', 'true')
    # Imported mesh names and local IDs change. Match by public scenery UUID
    # and compare ordered members, including pieces with no attached fixtures.
    def identity_of(piece):
        return piece['id'] if piece.get('kinetic') else 'mvr-' + str(uuid5(namespace, 'piece/' + piece['id']))
    assignments = {identity_of(p): p.get('hung', []) for p in approved['set']}
    members = [head_id for ids in assignments.values() for head_id in ids]
    assert sorted(members) == sorted(f['id'] for f in approved['fixtures'])
    count = len(members)
    expect(q('#mi-summary')).to_contain_text(f'{count} support links restored')
    expect(q('#mi-summary')).to_contain_text('4 motion or wall supports matched by UUID')
    expect(q('#mi-summary')).not_to_contain_text('unresolved support links')
    expect(apply).to_be_enabled()
    apply.click()
    expect(q('#dialog')).to_be_hidden()
    reopened = save()
    assert reopened['fixtures'][0]['mvr']['rigging'] == approved['fixtures'][0]['mvr']['rigging']
    assert [f['id'] for f in reopened['fixtures']] == [f['id'] for f in approved['fixtures']]
    assert len(reopened['set']) == len(assignments)
    assert [p['id'] for p in reopened['set']] == list(assignments)
    for left, right in zip(approved['cues'], reopened['cues'], strict=True):
        assert right['kinetic'] == left['kinetic']
        assert right.get('program') == left.get('program')
    assert {p['id']: p['kinetic'] for p in reopened['set'] if 'kinetic' in p} == {
        p['id']: p['kinetic'] for p in approved['set'] if 'kinetic' in p}
    assert {w['id']: w['parentPieceId'] for w in reopened['wallSurfaces'] if 'parentPieceId' in w} == {
        w['id']: w['parentPieceId'] for w in approved['wallSurfaces'] if 'parentPieceId' in w}
    assert {p['id']: p.get('hung', []) for p in reopened['set']} == assignments, (
        'Rig + scenery changed support assignments or fixture order')
    q('#undo').click()
    assert save() == before, 'One undo of Rig + scenery did not restore the original production'
    assert not errors and not writes, (errors, writes)
    print(f'PASS Project > Open > Rig + scenery restored {count} ordered support links '
          f'across {len(assignments)} objects. One undo restored the entire show.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    base = parser.parse_args().base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost') or url.query or url.fragment):
        parser.error('Use a loopback preview with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base)
        finally:
            browser.close()
