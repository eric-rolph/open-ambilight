"""Rehearse strip and Nightfall CAD pairing on an isolated loopback preview."""
import argparse
from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from playwright.sync_api import expect, sync_playwright

from smoke_mvr_reconcile import moved as move_fixture
from smoke_production_revision import operator_edits, verify_revision


def revise(delivered, edit):
    filename = 'GeneralSceneDescription.xml'
    buf = BytesIO()
    with ZipFile(BytesIO(delivered)) as source, ZipFile(buf, 'w', ZIP_DEFLATED) as out:
        root = ET.fromstring(source.read(filename))
        edit(root)
        out.writestr(filename, ET.tostring(root, encoding='utf-8'))
        for member in source.namelist():
            if member != filename:
                out.writestr(member, source.read(member))
    return buf.getvalue()


def partial_return(delivered):
    """Build two ambiguous same-mode rows alongside 398 intact fixture identities."""
    def edit(root):
        root.remove(root.find('UserData'))
        lighting = root.find("./Scene/Layers/Layer[@name='Lighting']/ChildList")
        scenery = root.find("./Scene/Layers/Layer[@name='Scenery']/ChildList")
        fixtures = lighting.findall('Fixture')
        assert len(fixtures) == 400
        moved, missing, template = fixtures[:3]
        common = {f.findtext('GDTFSpec') for f in fixtures[:3]}
        assert len(common) == 1
        prior = {f.get('uuid') for f in fixtures}
        old_id = moved.get('uuid')
        lighting.remove(moved)
        lighting.remove(missing)
        moved.set('uuid', '66b25b34-6704-4d6b-8f67-97df093d1303')

        # Opposing quarter turns cancel. Group X +100 and Truss local Y -150
        # compose to X +250 mm. The fixture's local Matrix remains untouched.
        group = ET.Element('GroupObject', name='Touring pod', uuid='a231d838-7524-46d3-9558-fa73e428737c')
        ET.SubElement(group, 'Matrix').text = '{0,1,0}{-1,0,0}{0,0,1}{100,0,0}'
        truss = next(n for n in scenery.findall('SceneObject') if n.get('name').endswith('Truss 1'))
        scenery.remove(truss)
        truss.tag = 'Truss'
        truss.find('Geometries/Geometry3D').append(deepcopy(truss.find('Matrix')))
        truss.find('Matrix').text = '{0,-1,0}{1,0,0}{0,0,1}{0,-150,0}'
        ET.SubElement(truss, 'ChildList').append(moved)
        ET.SubElement(group, 'ChildList').append(truss)
        lighting.insert(0, group)

        # The missing head remains patched locally. Use a different head as
        # the template for the added spare, on a free universe and position.
        extra = deepcopy(template)
        extra.set('uuid', 'b982bcba-d7c7-4af5-b1a0-c7e5d51fc768')
        extra.set('name', 'Tour spare')
        for tag in ('FixtureID', 'FixtureIDNumeric', 'UnitNumber'):
            extra.find(tag).text = '401'
        extra.find('Matrix').text = '{1,0,0}{0,1,0}{0,0,1}{3000,1000,8500}'
        extra.find('Addresses/Address').text = str(101 * 512 + 1)
        lighting.append(extra)
        returned = root.findall('.//Fixture')
        ids = {f.get('uuid') for f in returned}
        assert len(ids) == len(returned) == 400 and returned[0] is moved and returned[-1] is extra
        assert prior - ids == {old_id, missing.get('uuid')}
        assert ids - prior == {moved.get('uuid'), extra.get('uuid')}
    return revise(delivered, edit)


def strip_return(delivered):
    def edit(root):
        strip, = root.findall('.//Fixture')
        strip.set('uuid', 'b2088e0f-31de-4382-9e41-09410ea6f350')
    return revise(move_fixture(delivered, 50, True), edit)


def changed_mode(delivered, approved):
    """Return a real exported replacement GDTF with the original mount position."""
    with ZipFile(BytesIO(delivered)) as source:
        old = ET.fromstring(source.read('GeneralSceneDescription.xml')).find('.//Fixture')

    def edit(root):
        root.remove(root.find('UserData'))
        new = root.find('.//Fixture')
        assert old.get('uuid') == new.get('uuid')
        assert '65 ch' in old.findtext('GDTFMode') and '42 ch' in new.findtext('GDTFMode')
        assert old.findtext('GDTFSpec') != new.findtext('GDTFSpec')
        new.find('Matrix').text = old.findtext('Matrix')
    return revise(approved, edit)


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
    files = '[data-act=files]:visible'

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

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    def upload(incoming):
        q(files).first.click()
        with page.expect_file_chooser() as chooser:
            q('#dialog [data-act=importMvr]').click()
        chooser.value.set_files(mvr('Partial return.mvr', incoming))

    def open_local(local):
        q('button.project').click()
        with page.expect_file_chooser() as chooser:
            q('#dialog [data-act=open]').click()
        chooser.value.set_files(dict(name='Local.show.json', mimeType='application/json',
                                     buffer=json.dumps(local).encode()))
        expect(q('button.project span')).to_have_text(local['name'])
        assert save() == local

    def open_revision(local, incoming):
        open_local(local)
        upload(incoming)

    def match_report(count=400):
        with page.expect_download() as saved:
            q('#mi-save-pairs').click()
        report = json.loads(saved.value.path().read_bytes())
        assert report['format'] == 'open-ambilight/fixture-review-1'
        assert len(report['rows']) == count
        return report

    # Even a single compatible unit requires a decision if its UUID changed.
    page.goto(base + '?show=strip', wait_until='domcontentloaded')
    strip = save()
    strip['name'] = 'Protected strip rehearsal'
    unit, = strip['fixtures']
    assert unit['ledCount'] == 120
    strip['cues'][0].setdefault('tracking', {}).setdefault(unit['id'], {})['cell:120:color'] = dict(
        kind='move', owner='operator', value='#123abc', protected=True)
    original = download(files, 'exportMvr')
    open_local(strip)
    page.keyboard.press('/')
    q('.sm-search input').fill('CAD revision')
    with page.expect_file_chooser() as picker:
        q('.sm-search input').press('Enter')
    picker.value.set_files(mvr('Partial strip.mvr', strip_return(original)))
    expect(q('#mi-cad')).to_be_visible()
    expect(q('[data-mi=rig]')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-base').set_input_files(mvr('Original.mvr', original))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr')
    pair = q('select[data-pair="0"]')
    expect(pair).to_have_value('')
    expect(q('#mi-apply')).to_be_disabled()
    pair.select_option('skip')
    expect(q('#mi-apply')).to_be_disabled()
    pair.select_option('0')
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    expected = deepcopy(strip)
    expected['fixtures'][0]['x'] += .05 / strip['venue']['width']
    assert save() == expected, 'Expected only the 50 mm move'
    q('#undo').click()
    assert save() == strip
    print('PASS single strip rematched manually, +50 mm, protected cell 120 and undo.')

    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded')
    before = operator_edits(save())
    assert len(before['fixtures']) == 400 and len(before['cues']) == 32
    rail = next(f['id'] for f in before['fixtures'] if f['personality'].get('catalog') == 'x4-bar-20-89')
    before['cues'][0]['tracking'].setdefault(rail, {})['cell:20:color'] = dict(
        kind='move', owner='operator', value='#ffee00', protected=True)
    delivered = download(files, 'exportMvr')
    incoming = partial_return(delivered)
    open_revision(before, incoming)
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true', timeout=25000)
    expect(q('#mi-apply')).to_be_disabled()
    # Equal fixture counts and intact GDTFs alone cannot establish ancestry.
    q('#mi-base').set_input_files(mvr('Wrong base.mvr', incoming))
    expect(q('#mi-pick-base')).to_be_enabled(timeout=25000)
    expect(q('#mi-summary')).to_contain_text('Choose the original exported MVR with matching fixture UUIDs')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-base').set_input_files(mvr('Delivered.mvr', delivered))
    expect(q('#mi-ancestor')).to_contain_text('Delivered.mvr', timeout=25000)
    status = q('#mi-pair-status')
    expect(status).to_be_visible()
    expect(status).to_contain_text('398 verified by ID')
    expect(status).to_contain_text('2 to review')
    initial = status.inner_text()
    moved, extra = q('select[data-pair="0"]'), q('select[data-pair="399"]')
    expect(moved).to_be_visible()
    expect(extra).to_be_visible()
    assert moved.input_value() == extra.input_value() == '', 'Guessed a match without operator approval'
    assert set(moved.locator('option').evaluate_all('options => options.map(o => o.value)')) == {'', '0', '1', 'skip', 'add'}
    expect(q('#mi-apply')).to_be_disabled()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for element in (q('#mi-body'), moved, extra):
            assert element.evaluate('e => e.getBoundingClientRect().right <= innerWidth + 1'), width
        assert q('#mi-body').evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width

    def resolve():
        moved.select_option('0')
        assert extra.evaluate('s => [...s.options].find(o => o.value === "0")?.disabled')
        expect(q('#mi-apply')).to_be_disabled()
        if extra.input_value() != 'skip':
            extra.select_option('skip')
        expect(q('#mi-apply')).to_be_disabled()
        expect(q('#mi-retain')).not_to_be_checked()
        q('#mi-retain').check()
        expect(status).not_to_have_text(initial)
        expect(q('#mi-summary')).to_contain_text('399 paired fixtures · 1 to update')

    def prepare():
        q('#mi-reaim').check()
        if not q('#mi-production').evaluate('e => e.open'):
            q('#mi-production summary').first.click()
        q('#mi-unit').select_option(index=0)
        q('#mi-mode').select_option('rivale-42')
        q('#mi-add-mode').click()
        q('#mi-score').select_option('prism')
        expect(q('#mi-apply')).to_be_disabled()
        q('#mi-prepare').click()
        expect(q('#mi-ready')).to_contain_text('1 replacement', timeout=25000)
        expect(q('#mi-ready')).to_contain_text('32 cues rescored')
        expect(q('#mi-apply')).to_be_enabled()

    resolve()
    print('Pairing', initial, '->', status.inner_text())
    report = match_report()
    rows = report['rows']
    assert rows[0]['decision'] == 'paired' and rows[0]['studio'] == before['fixtures'][0]['name']
    assert rows[0]['path'] == ['Lighting', 'Touring pod', 'House · Truss 1']
    assert rows[-1]['decision'] == 'set aside' and rows[-1]['incoming'] == 'Tour spare'
    assert sum(row['decision'] == 'same UUID' for row in rows) == 398
    retained, = report['unmatchedStudio']
    assert retained['decision'] == 'keep' and retained['name'] == before['fixtures'][1]['name']
    prepare()
    # Preserve dormant Keep decisions across a second score and let the
    # operator release one even when the visible score leaves the cue alone.
    q('#mi-ribbon button').nth(1).click()
    q('#mi-keep').check()
    q('#mi-score').select_option('')
    expect(q('#mi-scoreboard')).to_be_hidden()
    expect(q('#mi-ribbon button')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('0 cues rescored')
    expect(q('#mi-proof')).to_contain_text('1 already unchanged')
    q('#mi-originals summary').click()
    expect(q('#mi-held-cues li')).to_contain_text(before['cues'][1]['name'])
    q('#mi-held-cues button').click()
    expect(q('#mi-originals')).to_be_hidden()
    expect(q('#mi-proof')).not_to_contain_text('already unchanged')
    # Unlinking a pairing invalidates its replacement and the prepared
    # review. An independent replacement on a verified ID stays staged.
    q('#mi-unit').select_option(index=2)
    q('#mi-mode').select_option('rivale-42')
    q('#mi-add-mode').click()
    expect(q('#mi-picks li')).to_have_count(2)
    q('#mi-sections').click()
    q('#ss-fill').click()
    q('#ss-parts button').nth(1).click()
    q('#ss-style').select_option('lagoon')
    q('#ss-pin').check()
    q('#ss-stage').click()
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('2 replacements')
    moved.select_option('')
    expect(q('#mi-apply')).to_be_disabled()
    resolve()
    expect(q('#mi-omitted')).to_contain_text(before['fixtures'][0]['name'])
    expect(q('#mi-scoreboard')).to_be_hidden()
    expect(q('#mi-apply')).to_be_disabled()
    expect(q('#mi-picks li')).to_have_count(1)
    expect(q('#mi-picks li')).to_have_attribute('data-fixture-id', before['fixtures'][2]['id'])
    expect(q('#mi-score')).to_have_value('sections')
    with page.expect_download() as paired:
        q('#mi-save-review').click()
    decision = json.loads(paired.value.path().read_bytes())['production']
    assert decision['choices'] == [[before['fixtures'][2]['id'], 'rivale-42']]
    assert decision['sections'][1]['style'] == 'lagoon' and decision['sections'][1]['pinned']
    q('#mi-picks li button').click()
    expect(q('#mi-picks li')).to_have_count(0)
    print('PASS dormant original released, reassigned mode cleared, independent mode and pinned style preserved.')
    page.once('dialog', lambda d: d.accept())
    prepare()
    expect(q('#mi-omitted')).to_be_hidden()
    if not q('#mi-audition').evaluate('e => e.open'):
        q('#mi-impact').click()
    expect(q('#mi-before')).to_be_visible()
    expect(q('#mi-after')).to_be_visible()
    expect(q('#mi-delta')).to_contain_text('23 released')
    q('#mi-virtual').check()
    expect(q('#mi-proposed-label')).to_contain_text('virtual replacements on')
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    after = save()
    verify_revision(before, after)
    mode_mvr = changed_mode(delivered, download(files, 'exportMvr'))
    q('#undo').click()
    assert save() == before, 'Single undo did not restore the local production'
    q('#redo').click()
    assert save() == after, 'Redo changed the approved production'
    print('PASS Nightfall 398 UUID matches + 1 manual pair, 1 retained unit, 1 skipped spare, '
          'nested truss +250 mm, muted Rivale 65 to 42, protected focus, cell, gobo, fade, '
          'level, wall and video call, 32 rescored cues, undo and redo.')

    # Repeat with only a changed factory mode in the incoming drawing.
    # The operator must accept the returned mode before reviewing the cue remap.
    q('#undo').click()
    assert save() == before
    upload(mode_mvr)
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true', timeout=25000)
    q('#mi-base').set_input_files(mvr('Delivered.mvr', delivered))
    expect(q('#mi-ancestor')).to_contain_text('Delivered.mvr', timeout=25000)
    expect(status).to_contain_text('399 verified by ID')
    expect(moved).to_have_value('')
    expect(q('#mi-apply')).to_be_disabled()
    moved.select_option('0')
    report = match_report()
    assert not report['unmatchedStudio']
    assert report['rows'][0]['proposedMode'] == 'rivale-42'
    if not q('#mi-production').evaluate('e => e.open'):
        q('#mi-production summary').first.click()
    expect(q('#mi-picks li')).to_have_count(1)
    expect(q('#mi-picks li')).to_contain_text('From drawing')
    expect(q('#mi-picks li button')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    with page.expect_download() as mode_draft:
        q('#mi-save-review').click()
    q('#mi-review-file').set_input_files(dict(name='Mode.cad.json', mimeType='application/json',
                                             buffer=mode_draft.value.path().read_bytes()))
    expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
    expect(q('#mi-picks li')).to_contain_text('From drawing')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('1 replacement', timeout=25000)
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    expected = deepcopy(before)
    head = expected['fixtures'][0]
    head.update(personality=after['fixtures'][0]['personality'], enabled=False)
    for cue in expected['cues']:
        wheel = cue.get('tracking', {}).get(head['id'], {}).get('fixedGobo')
        if wheel and wheel['value'] is not None:
            wheel['value'] = wheel['value'].replace('rivale-65:', 'rivale-42:', 1)
    assert save() == expected, 'Only the returned mode, mute and wheel remap were approved'
    q('#undo').click()
    assert save() == before
    print('PASS returned 42-channel profile, unchanged UUID and position, '
          'explicit acceptance, muted replacement, protected detent and undo.')

    # The 42-channel unit fits at 102.449. The expanded mode would end at
    # channel 513. CAD proposes the correct address together with its mode.
    compact = deepcopy(expected)
    compact['name'] = 'Address and mode rehearsal'
    compact['fixtures'][0].update(dmxUniverse=102, dmxChannel=449)
    open_local(compact)
    compact_base = download(files, 'exportMvr')
    upload(revise(delivered, lambda root: root.remove(root.find('UserData'))))
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true', timeout=25000)
    q('#mi-base').set_input_files(mvr('Compact.mvr', compact_base))
    expect(q('#mi-ancestor')).to_contain_text('Compact.mvr', timeout=25000)
    expect(status).to_contain_text('399 verified by ID')
    moved.select_option('0')
    expect(q('#mi-summary')).to_contain_text('Review the DMX address selection')
    expect(q('#mi-apply')).to_be_disabled()
    patch = q('[data-cad=patch]')
    expect(patch).to_be_enabled()
    expect(patch).not_to_be_checked()
    row = q('input[data-row="0"]')
    row.uncheck()
    expect(q('#mi-summary')).to_contain_text('0 to update')
    expect(q('#mi-picks li')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    row.check()
    expect(q('#mi-summary')).to_contain_text('Review the DMX address selection')
    patch.check()
    expect(q('#mi-summary')).to_contain_text('1 mode change from CAD')
    expect(q('#mi-apply')).to_be_disabled()
    expect(q('#mi-picks li')).to_contain_text('From drawing')
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('1 replacement', timeout=25000)
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    expanded = deepcopy(before)
    expanded['name'] = compact['name']
    expanded['fixtures'][0]['enabled'] = False
    assert save() == expanded, 'Expected 65 channels at 1.1, muted, with the protected wheel restored'
    q('#undo').click()
    assert save() == compact, 'Undo failed to restore the compact mode at 102.449'
    print('PASS channel 513 overflow blocked, fixture exclusion skipped the mode, '
          'address correction and 65-channel mode at 1.1 applied together, undo restored 102.449.')

    # Remove a programmed head and a second, hang-only head. Add the unpaired
    # spare. All actions must remain inspectable and reversible after a reload.
    def missing(root):
        lighting = root.find("./Scene/Layers/Layer[@name='Lighting']/ChildList")
        fourth = lighting.findall('Fixture')[1]
        assert fourth.get('name') == before['fixtures'][3]['name']
        lighting.remove(fourth)

    def resume(data):
        with page.expect_file_chooser() as chooser:
            q('#mi-resume-review').click()
        chooser.value.set_files(dict(name='Drawing.cad.json', mimeType='application/json', buffer=data))

    def capture(name, locator):
        if dest := os.environ.get('STUDIO_SAMPLE_DIR'):
            Path(dest).mkdir(parents=True, exist_ok=True)
            q(locator).screenshot(path=Path(dest) / (name + '.png'))

    returned = revise(incoming, missing)
    # Nightfall now uses every head in explicit layer selections. Model a
    # locally unprogrammed spare for this removal exercise only. Head #2
    # retains its masks and must stay protected from removal.
    spare_id = before['fixtures'][3]['id']
    for cue in before['cues']:
        for layer in cue['layers']:
            if spare_id in layer.get('mask', []):
                assert len(layer['mask']) > 1
                layer['mask'].remove(spare_id)
    before['fixtures'][3]['name'] = 'Special · local edit'
    before['fixtures'][3]['circuit'] = 'Stage left'
    open_revision(before, returned)
    expect(status).to_contain_text('397 verified by ID')
    moved.select_option('0')
    with page.expect_download() as partial:
        q('#mi-save-review').click()
    moved.select_option('skip')
    resume(partial.value.path().read_bytes())
    expect(q('#mi-replace-review')).to_be_visible()
    expect(moved).to_have_value('skip')
    q('#mi-keep-review').click()
    expect(moved).to_have_value('skip')
    moved.select_option('')
    resume(partial.value.path().read_bytes())
    expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
    q('#mi-base').set_input_files(mvr('Incorrect.mvr', b'corrupt'))
    expect(q('#mi-ancestor')).to_contain_text('Original rejected')
    expect(q('#mi-apply')).to_be_disabled()
    expect(moved).to_have_value('0')
    q('#mi-base').set_input_files(mvr('Delivered.mvr', delivered))
    expect(q('#mi-ancestor')).to_contain_text('Delivered.mvr', timeout=25000)
    expect(moved).to_have_value('0')
    extra = q('select[data-pair="398"]')
    extra.select_option('add')
    expect(q('#mi-apply')).to_be_disabled()
    template = q('select[data-template="398"]')
    template.select_option('2')
    carrier = next(i for i, p in enumerate(before['set']) if before['fixtures'][3]['id'] in p.get('hung', []))
    support = q('select[data-support="398"]')
    support.select_option(str(carrier))
    expect(q('[data-retire="1"]')).to_be_disabled()
    q('#mi-local-rows details summary').first.click()
    expect(q('#mi-local-rows ul').first).to_contain_text('Layer selection')
    q('#mi-local-rows details summary').first.click()
    q('[data-retire="3"]').check()
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-retain').check()
    expect(q('#mi-summary')).to_contain_text('changed locally')
    expect(q('#mi-apply')).to_be_disabled()
    q('[data-discard="3"]').check()
    expect(q('#mi-summary')).to_contain_text('1 added muted (+) · 1 removed (×) · 400 in revised patch')
    expect(q('#mi-apply')).to_be_enabled()
    q('[data-row="0"]').uncheck()
    support.select_option('')
    expect(q('[data-row="0"]')).not_to_be_checked()
    support.select_option(str(carrier))
    expect(q('[data-row="0"]')).not_to_be_checked()
    q('[data-row="0"]').check()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for selector in ('#mi-body', '#mi-cad', '#mi-pairing', '#mi-local-rows', '#mi-pair-rows'):
            size = q(selector).evaluate('e => [e.scrollWidth, e.clientWidth]')
            assert size[0] <= size[1] + 1, (width, selector, size)
        for selector in ('#mi-pair-rows', '#mi-local-rows'):
            assert q(selector).evaluate('e => e.scrollHeight <= e.clientHeight + 1'), (width, selector)
        if width in (390, 1440):
            page.set_viewport_size(dict(width=width, height=1920))
            capture('Matches-' + str(width), '#mi-pairing')
            page.set_viewport_size(dict(width=width, height=920))
    with page.expect_download() as saved:
        q('#mi-save-review').click()
    data = saved.value.path().read_bytes()
    assert len(data) < 2048 and b'Tour spare' not in data
    report = match_report(399)
    assert report['rows'][-1]['decision'] == 'add muted'
    assert report['rows'][-1]['support'] == before['set'][carrier]['name']
    assert [x['decision'] for x in report['unmatchedStudio']] == ['keep', 'remove']
    assert set(report['unmatchedStudio'][1]['localChanges']) == {'name', 'power or cable'}
    page.keyboard.press('Escape')
    assert save() == before
    page.reload(wait_until='domcontentloaded')
    open_revision(before, returned)
    expect(status).to_contain_text('397 verified by ID')
    resume(data)
    expect(q('#mi-review-state')).to_contain_text('same original MVR')
    expect(moved).to_have_value('')
    q('#mi-base').set_input_files(mvr('Delivered.mvr', delivered))
    expect(q('#mi-ancestor')).to_contain_text('Delivered.mvr', timeout=25000)
    resume(data)
    expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
    expect(moved).to_have_value('0')
    expect(extra).to_have_value('add')
    expect(template).to_have_value('2')
    expect(support).to_have_value(str(carrier))
    expect(q('[data-retire="3"]')).to_be_checked()
    expect(q('#mi-retain')).to_be_checked()
    expect(q('[data-discard="3"]')).not_to_be_checked()
    expect(q('#mi-apply')).to_be_disabled()
    q('[data-discard="3"]').check()
    expect(q('#mi-apply')).to_be_enabled()
    resume(b'{}')
    expect(q('#mi-review-state')).to_contain_text('Invalid CAD review')
    expect(q('[data-retire="3"]')).to_be_checked()
    q('#mi-production summary').first.click()
    assert q('#mi-unit option').nth(3).get_attribute('value') == before['fixtures'][4]['id']
    expect(q('#mi-unit option').last).to_contain_text('Tour spare')
    q('#mi-impact').click()
    expect(q('#mi-cue option')).to_have_count(32)
    expect(q('#mi-delta')).to_contain_text('65 added')
    expect(q('#mi-delta')).to_contain_text('65 released')
    changes = q('#mi-dependencies')
    expect(changes).to_be_visible()
    changes.locator('[data-kind="Movement"]').click()
    expect(changes.locator('[data-impact]').first).to_contain_text('Movement')
    changes.locator('[data-impact] summary').first.click()
    target = changes.locator('[data-impact] select').first
    expect(target.locator('option').nth(1)).to_have_count(1)
    target.select_option(index=1)
    assert target.input_value()
    expect(q('#mi-highlight')).to_contain_text('Highlight')
    previous = q('#mi-cue').input_value()
    changes.locator('[data-jump]').click()
    assert q('#mi-cue').input_value() != previous
    expect(q('#mi-highlight')).to_be_empty()
    expect(changes.locator('[data-impact]').first).to_contain_text('Movement')
    expect(q('#mi-delta')).to_contain_text('65 added')
    page.set_viewport_size(dict(width=1440, height=1300))
    capture('Rig-changes', '#mi-audition')
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for sel in ('#mi-dependencies', '#mi-audition', '#mi-body'):
            assert q(sel).evaluate('e => e.scrollWidth <= e.clientWidth + 1'), (sel, width)
    changes.locator('[data-kind="Layer"]').click()
    expect(changes.locator('[data-impact]').first).to_contain_text('Layer')
    changes.locator('[data-kind=""]').click()
    q('#mi-cue').select_option(index=0)
    q('#mi-virtual-add').check()
    expect(q('#mi-proposed-label')).to_contain_text('new units simulated')
    expect(q('#mi-delta')).to_contain_text('65 added')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    capture('Membership', '#mi-audition')
    q('#mi-play').click()
    expect(q('#mi-play')).to_have_text('Pause')
    q('[data-angle=front]').click()
    expect(q('#mi-play')).to_have_text('Pause')
    page.wait_for_function("parseFloat(document.querySelector('#mi-seconds').textContent) > 0.12")
    q('#mi-compare').click()
    expect(q('#mc-state')).to_contain_text('397 UUID matches')
    expect(q('#mc-state')).to_contain_text('4 rows need review')
    expect(q('#mc-state')).not_to_contain_text('0 rig changes')
    expect(q('#mc-filter option:checked')).to_contain_text('Needs review')
    expect(q('#mc-list article')).to_have_count(4)
    expect(q('#mc-list .mc-missing')).to_have_count(2)
    expect(q('#mc-list .mc-unexpected')).to_have_count(1)
    q('#mc-filter').select_option('0')
    expect(q('#mc-count')).to_contain_text('of 401')
    q('#mc-back').click()
    expect(q('#mi-play')).to_have_text('Play cue')
    expect(q('#mi-virtual-add')).to_be_checked()
    expect(q('[data-discard="3"]')).to_be_checked()
    expect(support).to_have_value(str(carrier))
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    final = save()
    expected = deepcopy(before)
    removed = expected['fixtures'].pop(3)['id']
    for piece in expected['set']:
        if removed in piece.get('hung', []):
            piece['hung'].remove(removed)
            if not piece['hung']:
                del piece['hung']
    original = expected['fixtures'][0]
    position = final['fixtures'][0]['x']
    assert abs((position-original['x'])*before['venue']['width']-.250) < 1e-7
    original['x'] = position
    spare = final['fixtures'][-1]
    assert spare['name'] == 'Tour spare' and spare['enabled'] is False
    assert spare['id'] == 'b982bcba-d7c7-4af5-b1a0-c7e5d51fc768'
    assert (spare['dmxUniverse'], spare['dmxChannel']) == (102, 1)
    assert spare['personality'] == before['fixtures'][2]['personality']
    assert abs((spare['x'] - .5)*before['venue']['width'] - 3) < 1e-7
    expected['fixtures'].append(spare)
    expected['set'][carrier].setdefault('hung', []).append(spare['id'])
    assert expected == final, 'Programming or other fixtures changed'
    q('#undo').click()
    assert save() == before
    q('#redo').click()
    assert save() == final
    fresh = download(files, 'exportMvr')
    open_local(final)
    upload(fresh)
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 0 to update')
    expect(q('#mi-apply')).to_be_disabled()
    page.keyboard.press('Escape')
    assert save() == final
    assert not errors and not writes, (errors, writes)
    print('PASS 397 UUIDs, manual pairing, stored mask guard, explicit detach, muted addition on support, '
          'interrupted review recovery, 65 added and released slots, 25 ms step, exact undo, redo, '
          'reopen and unchanged redelivery. No writes to network.')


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
