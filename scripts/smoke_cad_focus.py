"""Test shared plot targets and protected cue aims in Chrome on a loopback preview."""
import argparse
from copy import deepcopy
from io import BytesIO
import json
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import revise
from smoke_production_revision import operator_edits


TARGET = 'f1958da6-332e-4764-91fa-c1aaacfbc58e'
NAME = 'Bridge & stairs'
BASIS = [0, 1, 0, -1, 0, 0, 0, 0, 1]


def point(y):
    return dict(name=NAME, uuid=TARGET, world=BASIS + [1000, y, 50])


def check_plot(archive, y):
    with ZipFile(BytesIO(archive)) as src:
        assert src.testzip() is None
        root = ET.fromstring(src.read('GeneralSceneDescription.xml'))
        fixtures = root.findall('.//Fixture')
        assert len(fixtures) == 400
        links = [f.findtext('Focus', '').lower() for f in fixtures]
        assert links[:2] == [TARGET, TARGET] and links.count(TARGET) == 2
        shared, = [p for p in root.findall('.//FocusPoint') if p.get('uuid').lower() == TARGET]
        assert shared.get('name') == NAME
        assert shared.findtext('Matrix') == '{0,1,0}{-1,0,0}{0,0,1}{1000,' + str(y) + ',50}'


def nested_return(delivered):
    def edit(root):
        root.remove(root.find('UserData'))
        lighting = root.find("./Scene/Layers/Layer[@name='Lighting']/ChildList")
        shared, = [p for p in lighting.findall('FocusPoint') if p.get('uuid').lower() == TARGET]
        lighting.remove(shared)
        shared.set('uuid', TARGET.upper())
        # The local X of 325 becomes 825 mm on world Y after translation and rotation.
        group = ET.SubElement(lighting, 'GroupObject', uuid='c59ad7ff-382e-434b-883d-8f9a22ac4e4d')
        ET.SubElement(group, 'Matrix').text = '{0,1,0}{-1,0,0}{0,0,1}{1000,500,0}'
        shared.find('Matrix').text = '{1,0,0}{0,1,0}{0,0,1}{325,0,50}'
        ET.SubElement(group, 'ChildList').append(shared)
    return revise(delivered, edit)


def run(page, base):
    q = page.locator
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(25000)
    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded')
    files = '[data-act=files]:visible'

    def preview():
        expect(q('button.output')).to_have_text('Preview')
        expect(q('button.output.armed')).to_have_count(0)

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

    def load(show):
        q('button.project').click()
        with page.expect_file_chooser() as chooser:
            q('#dialog [data-act=open]').click()
        chooser.value.set_files(dict(name='Rehearsal.show.json', mimeType='application/json',
                                     buffer=json.dumps(show).encode()))
        expect(q('button.project span')).to_have_text(show['name'])
        assert save() == show
        preview()

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    preview()
    base_show = save()
    base_show['name'] = 'Shared target rehearsal'
    for i, f in enumerate(base_show['fixtures'][:2]):
        f.update(enabled=False, focus='Soloist ' + str(i + 1), mvr=dict(sourceId=f['id'], focusPoint=point(600)))
    base_show['fixtures'][1]['mvr']['focusPoint']['uuid'] = TARGET.upper()
    load(base_show)
    delivered = download(files, 'exportMvr')
    check_plot(delivered, 600)

    local = operator_edits(base_show)
    for f in local['fixtures'][:2]:
        f['mvr']['focusPoint']['world'][10] = 650
    load(local)
    q(files).first.click()
    with page.expect_file_chooser() as chooser:
        q('#dialog [data-act=importMvr]').click()
    chooser.value.set_files(mvr('Nested.mvr', nested_return(delivered)))
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true', timeout=25000)
    q('#mi-base').set_input_files(mvr('Original.mvr', delivered))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
    expect(q('#mi-count-plotFocus')).to_have_text('2')
    expect(q('[data-cad=plotFocus]')).not_to_be_checked()
    expect(q('#mi-apply')).to_be_disabled()
    q('[data-cad=plotFocus]').check()
    expect(q('#mi-summary')).to_contain_text('2 conflicts')
    expect(q('#mi-apply')).to_be_disabled()
    q('select[data-resolve="0/plotFocus"]').select_option('returned')
    q('select[data-resolve="1/plotFocus"]').select_option('studio')
    expect(q('#mi-summary')).to_contain_text('Shared plot target ' + NAME)
    expect(q('#mi-apply')).to_be_disabled()
    q('select[data-resolve="1/plotFocus"]').select_option('returned')
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 2 to update')
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    preview()
    expected = deepcopy(local)
    for f in expected['fixtures'][:2]:
        f['mvr']['focusPoint'] = dict(point(825), uuid=TARGET.upper())
    assert save() == expected, 'Only the two linked plot targets can change'
    check_plot(download(files, 'exportMvr'), 825)
    q('#undo').click()
    assert save() == local, 'Undo did not restore both local targets and all cue programming'
    check_plot(download(files, 'exportMvr'), 650)
    preview()
    assert not errors and not writes, (errors, writes)
    print('PASS shared focus with mixed UUID case on 2 muted fixtures, Y 600 / 650 / 825 mm, '
          '2 conflicts, split approval blocked, single target on re-export, protected cues and undo.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5302/')
    base = parser.parse_args().base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost')):
        parser.error('Use a loopback preview with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base)
        finally:
            browser.close()
