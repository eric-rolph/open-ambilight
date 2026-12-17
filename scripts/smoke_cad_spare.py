"""Rehearse a returned MVR with no free receiver on two rigs in isolated Chrome.

Use a loopback Studio preview. Pass --evidence DIR for captures, MVR drawings,
the operator review, equipment request, paused channel CSVs and show files.
--cross-read also requires pymvr and pygdtf on PYTHONPATH.
"""

import argparse
import csv
import json
import math
from copy import deepcopy
from io import BytesIO, StringIO
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from smoke_cad_adapt import GOBO, verify_rescore
from smoke_cad_pairing import revise
from smoke_mode_impact import WASH, swap_to_wash
from smoke_production_revision import operator_edits

HEAD = 'rivale-65'
POSITION = {'x': 5.725, 'height': 11.375, 'depth': 4.125}
START = 448  # Last valid 65-slot placement on a 512-slot universe.


def rehearsal(source, small):
    show = operator_edits(source)
    head, *others = show['fixtures']
    unit = head['id']
    assert len(others) == 399 and len(show['cues']) == 32 and head['personality']['catalog'] == HEAD
    show['cues'][0]['tracking'][unit]['blade1a'] = {
        'kind': 'move',
        'value': 0.37,
        'owner': 'operator',
        'protected': True,
    }
    if not small:
        # Muted inventory is still patched. It cannot receive a live passage
        # or donate its address to the new head.
        for fixture in others:
            if fixture['personality'].get('catalog') == HEAD:
                fixture['enabled'] = False
        assert sum(not f['enabled'] for f in others) == 95
        return show

    # A local stage with just two fixtures. Keep the first programmed pattern,
    # its 16-bit blade position and the release at the end of the fourth cue.
    wash = next(f for f in others if f['personality'].get('catalog') == WASH)
    wash.update(dmxUniverse=1, dmxChannel=66)
    layer = next(layer for layer in show['cues'][0]['layers'] if layer['target'] == 'truss')
    cues = []
    for i, cue in enumerate(show['cues'][:4]):
        item = {
            'name': cue['name'],
            'id': cue['id'],
            'time': i * 2,
            'fade': 0,
            'notes': '',
            'layers': [dict(layer, id=f'local-{i}')],
            'focus': {},
        }
        if i in (0, 3):
            item['tracking'] = {unit: cue['tracking'][unit]}
        if i == 3:
            item['callNumber'] = 4.5
        cues.append(item)
    local = {k: show[k] for k in ('format', 'venue', 'levels', 'master', 'bpm', 'scenic', 'equipmentPreview')}
    return dict(local, name='Local stage spare rehearsal', fixtures=[head, wash], duration=8, cues=cues)


def small_return(root):
    root.remove(root.find('UserData'))
    head, wash = root.findall('.//Fixture')
    assert '65 ch' in head.findtext('GDTFMode') and wash.findtext('GDTFMode') == '15CH'
    for tag in ('GDTFSpec', 'GDTFMode'):
        head.find(tag).text = wash.findtext(tag)


OFFSETS = {'fixedGobo': 34, 'blade1a': 46}


def call(show, n):
    return show['cues'][n - 1].get('callNumber', n)


def verify_report(report, before, target, universe, spans):
    """Allowlist crew fields. No raw show, profile, programming or connection settings."""
    head = before['fixtures'][0]
    assert set(report) == {'format', 'status', 'review', 'venueM', 'requests'}
    assert report['format'] == 'open-ambilight/equipment-request-1' and report['status'] == 'planning'
    assert 'muted' in report['review'].lower()
    assert report['venueM'] == {key: before['venue'][key] for key in ('width', 'height', 'depth')}
    (request,) = report['requests']
    assert set(request) == {'source', 'receiver', 'passages'}
    assert request['source'] == {'name': head['name'], 'id': head['id']}
    assert request['receiver'] == {
        'id': target,
        'name': 'Spare · ' + head['name'],
        'catalog': HEAD,
        'profile': 'Rivale Profile',
        'mode': head['personality']['mode'],
        'universe': universe,
        'start': START,
        'end': 512,
        'positionM': POSITION,
    }
    rows = request['passages']
    assert len(rows) == len(spans) and {(r['first'], r['attribute']) for r in rows} == spans
    for r in rows:
        assert set(r) == {
            'first',
            'firstLabel',
            'last',
            'lastLabel',
            'playback',
            'detail',
            'attribute',
            'selectorChannel',
            'protected',
        }
        first, attr = r['first'], r['attribute']
        last = {1: 3, 10: 11, 17: 19, 28: 29}[first] if attr == 'fixedGobo' else len(before['cues'])
        assert r['playback'] == 'main' and r['last'] == last and r['detail']
        assert r['firstLabel'] == str(call(before, first)) and r['lastLabel'] == str(call(before, last))
        if attr == 'fixedGobo':
            assert f'Release at Cue {call(before, last + 1)}' in r['detail']
        assert r['protected'] is True and r['selectorChannel'] == START + OFFSETS[attr], r


def verify_commit(before, after, target, universe):
    """Reconstruct expected changes from the original, including releases and provenance."""
    reference = deepcopy(before)
    fixtures = reference['fixtures']
    original = before['fixtures'][0]
    head = fixtures[0]
    head.update(
        enabled=False,
        matchedPreview=True,
        personality=next(f['personality'] for f in fixtures if f['personality'].get('catalog') == WASH),
    )
    new = after['fixtures'][-1]
    assert new['id'] == target and all(target != f['id'] for f in fixtures)
    venue = before['venue']
    assert math.isclose(new['x'] * venue['width'], POSITION['x'])
    assert math.isclose((1 - new['y']) * venue['height'], POSITION['height'])
    assert math.isclose(new['depth'] * venue['depth'], POSITION['depth'])
    planned = dict(
        original,
        id=target,
        name='Spare · ' + original['name'],
        enabled=False,
        dmxUniverse=universe,
        dmxChannel=START,
        x=new['x'],
        y=new['y'],
        depth=new['depth'],
        watts=0,
        cable=0,
        focus='',
        pan=0,
        tilt=0,
        circuit='',
    )
    del planned['zoom']
    assert new == planned, 'Spare inherited a source setting or changed profile'
    fixtures.append(new)

    def endpoint(f, key):
        return {
            'id': f['id'],
            'name': f['name'],
            'mode': HEAD,
            'universe': f['dmxUniverse'],
            'start': f['dmxChannel'],
            'channel': f['dmxChannel'] + OFFSETS[key],
        }

    carried = []
    for i, cue in enumerate(reference['cues'], 1):
        tracked = cue.get('tracking', {})
        for key, move in tracked.pop(head['id'], {}).items():
            carried.append((i, key))
            step = {
                'from': endpoint(original, key),
                'to': endpoint(new, key),
                'cue': cue['id'],
                'first': i,
                'attribute': key,
                **move,
            }
            if 'callNumber' in cue:
                step['callNumber'] = cue['callNumber']
            tracked.setdefault(target, {})[key] = dict(move, protected=True, transfers=[step])
    starts = (1, 4) if len(fixtures) == 3 else (1, 4, 10, 12, 17, 20, 28, 30)
    assert sorted(carried) == [(1, 'blade1a'), *((i, 'fixedGobo') for i in starts)]
    assert reference == after, 'Changed fields outside approved transfers, mutes and patch'
    return reference


def verify_mvr(data, after, universe):
    with ZipFile(BytesIO(data)) as archive:
        root = ET.fromstring(archive.read('GeneralSceneDescription.xml'))
        fixtures = root.findall('.//Fixture')
        assert len({f.get('uuid') for f in fixtures}) == len(fixtures) == len(after['fixtures'])
        spare = fixtures[-1]
        assert spare.get('uuid') == after['fixtures'][-1]['id']
        assert spare.get('name') == after['fixtures'][-1]['name']
        assert spare.findtext('GDTFSpec') in archive.namelist() and '65 ch' in spare.findtext('GDTFMode')
        assert int(spare.findtext('Addresses/Address')) == (universe - 1) * 512 + START
        point = spare.findtext('Matrix').rsplit('{', 1)[1].rstrip('}').split(',')
        assert [round(float(n)) for n in point] == [-11275, -5875, 11375]


def cross_check(original, revised, target, universe, evidence):
    """Independently compare all identities, fixture breaks, footprints and positions."""
    from importlib.metadata import version

    from cross_read_mvr import read

    prior, mounts, profiles = read(original)
    rows, changed, linked = read(revised)
    assert profiles == linked == (2 if universe == 2 else 7)
    assert len(rows) == len(changed) == (3 if universe == 2 else 401)
    assert len(prior) == len(mounts) == len(rows) - 1
    (source,) = [key for key, patch in prior.items() if patch == (1, 1, 65)]
    expected = {**prior, source: (1, 1, 15), (target, 0): (universe, START, 65)}
    assert rows == expected
    assert {uid: m for uid, m in changed.items() if uid != target} == mounts
    assert [round(v) for v in changed[target][3][:3]] == [-11275, -5875, 11375]
    slots = sum(width for u, start, width in rows.values())
    assert slots == (95 if universe == 2 else 40455)
    result = {
        'readers': {name: version(name) for name in ('pymvr', 'pygdtf')},
        'fixtures': len(rows),
        'profiles': linked,
        'slots': slots,
        'unchangedMounts': len(mounts),
        'changedMode': source[0],
        'spare': target,
        'patch': rows[(target, 0)],
        'positionMM': changed[target][3][:3],
    }
    if evidence:
        (evidence / 'independent.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(f'PASS pymvr and pygdtf, {len(rows)} fixture identities and positions, {slots:,} slots.')


def run(page, base, evidence, small, cross_read=False):
    q = page.locator
    errors = []

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append(f'Unexpected {req.method} request')
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(25000)
    page.goto(base + '?show=nightfall&mix=redrocks&paused=1', wait_until='domcontentloaded')
    files = '[data-act=files]:visible'

    def download(selector, name=None):
        with page.expect_download() as result:
            q(selector).click()
        data = result.value.path().read_bytes()
        if evidence and name:
            (evidence / name).write_bytes(data)
        return data

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def export(menu, action):
        q(menu).first.click()
        data = download(f'#dialog [data-act={action}]')
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def save():
        return json.loads(export('button.project', 'save'))

    def upload(selector, name, content):
        with page.expect_file_chooser() as picker:
            q(selector).click()
        picker.value.set_files(
            {'name': name, 'mimeType': 'application/json', 'buffer': json.dumps(content).encode()}
        )

    def load(show):
        q('button.project').click()
        upload('#dialog [data-act=open]', 'Nightfall.show.json', show)
        expect(q('button.project span')).to_have_text(show['name'])
        assert save() == show

    before = rehearsal(save(), small)
    count = len(before['fixtures'])
    head = before['fixtures'][0]
    universe = 2 if small else 102
    spans = {(1, 'blade1a'), (1, 'fixedGobo')}
    if not small:
        spans.update((i, 'fixedGobo') for i in (10, 17, 28))
    load(before)
    original = export(files, 'exportMvr')
    returned = revise(original, small_return if small else swap_to_wash)
    if evidence:
        (evidence / 'original.show.json').write_text(json.dumps(before, ensure_ascii=False), encoding='utf-8')
        (evidence / 'original.mvr').write_bytes(original)
        (evidence / 'return.mvr').write_bytes(returned)

    def drawings(data, baseline):
        q(files).first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=importMvr]').click()
        picker.value.set_files({'name': 'Return.mvr', 'mimeType': 'application/zip', 'buffer': data})
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files({'name': 'Original.mvr', 'mimeType': 'application/zip', 'buffer': baseline})
        expect(q('#mi-ancestor')).to_contain_text('Original.mvr')

    apply = q('#mi-apply')
    dialog = q('#mi-adaptation')
    routes = dialog.locator('select[data-route]')
    stage = q('#mi-stage-adaptation')
    spare = dialog.locator('[data-ack="spare"]')
    checks = dialog.locator('input[type=checkbox][data-ack]')
    picks = q('#mi-picks li')

    def blocked():
        expect(routes).to_have_count(len(spans))
        for field in routes.all():
            expect(field).to_be_disabled()
            expect(field).to_contain_text('No compatible fixture')
        expect(spare).to_have_count(0)
        expect(q('#mi-spare')).to_contain_text('1 incompatible' if small else '95 muted')
        assert q('#mi-spare').bounding_box()['height'] < 200, 'Oversized fallback hides affected cues'
        expect(stage).to_be_disabled()

    drawings(returned, original)
    expect(q('#mi-pair-status')).to_contain_text(f'{count - 1} verified by ID')
    expect(apply).to_be_disabled()
    q('select[data-pair="0"]').select_option('skip')
    q('#mi-retain').check()
    q('[data-pair-adapt="0"]').press('Enter')
    expect(dialog).to_be_visible()
    capture('no-receiver')
    blocked()
    print(f'PASS {count} fixtures, no compatible receiver for {len(spans)} protected or tracked passages.')

    add = q('#mi-add-spare')
    update = q('#mi-update-spare')
    suggest = q('#mi-suggest-routes')
    position = dict(POSITION, universe=universe, start=START)

    def field(key):
        return q('#mi-spare-' + key)

    def check_position():
        for key, value in position.items():
            assert float(field(key).input_value()) == value

    def acknowledge():
        expect(spare).not_to_be_checked()
        for check in checks.all():
            if check.get_attribute('data-ack') != 'spare':
                check.check()
        expect(stage).to_be_disabled()
        spare.check()
        expect(stage).to_be_enabled()

    add.press('Enter')
    expect(spare).to_be_visible()
    free = (1, 81) if small else (14, 326)
    assert (int(field('universe').input_value()), int(field('start').input_value())) == free
    suggest.press('Enter')
    acknowledge()
    q('#mi-remove-spare').press('Enter')
    blocked()
    add.press('Enter')
    suggest.press('Enter')
    acknowledge()

    plot = dialog.locator('.extra-plot svg')
    plot.scroll_into_view_if_needed()
    bounds = plot.bounding_box()
    x, y = bounds['x'] + bounds['width'] / 2, bounds['y'] + bounds['height'] / 2
    page.mouse.move(x - 24, y + 12)
    page.mouse.down()
    page.mouse.move(x, y, steps=8)
    page.mouse.up()
    assert abs(float(field('x').input_value()) - 17) < 0.25
    assert abs(float(field('depth').input_value()) - 10) < 0.25
    expect(stage).to_be_disabled()
    capture('dragged')

    # U1.066 belongs to a wash on the small stage, and a muted head on tour.
    for key, value in dict(position, universe=1, start=66).items():
        field(key).fill(str(value))
    expect(stage).to_be_disabled()
    update.press('Enter')
    expect(stage).to_be_disabled()
    expect(dialog).to_contain_text('overlaps a reserved DMX address')
    capture('occupied')
    q('#mi-find-slots').click()
    expect(q('#mi-slot-message')).to_contain_text('65 free slots found')
    assert (int(field('universe').input_value()), int(field('start').input_value())) == free
    for key, value in POSITION.items():
        assert float(field(key).input_value()) == value
    expect(stage).to_be_disabled()
    update.press('Enter')
    expect(update).to_be_disabled()
    capture('recovered')
    field('universe').fill(str(universe))
    field('start').fill('449')
    update.press('Enter')
    expect(stage).to_be_disabled()
    expect(dialog).to_contain_text('65 slots in one universe')
    field('start').fill(str(START))
    update.press('Enter')
    check_position()
    for check in checks.all():
        expect(check).not_to_be_checked()
    suggest.press('Enter')
    target = routes.first.input_value()
    assert target and target not in {f['id'] for f in before['fixtures']}
    for route in routes.all():
        expect(route).to_have_value(target)
        expect(route).to_contain_text(f'U{universe}.448')
    capture('proposed')
    acknowledge()
    keys = sorted(check.get_attribute('data-ack') for check in checks.all())
    stage.press('Enter')
    expect(dialog).to_be_hidden()
    expect(picks).to_have_attribute('data-mode-key', WASH)
    expect(picks).to_contain_text(f'U{universe}.448')
    picks.evaluate('e => e.scrollIntoView({block:"center"})')
    capture('staged')
    print(f'PASS remove, occupied and overrun rejection, approval reset, nearest spare U{universe}.448–512.')

    def prepare(rescored=0):
        expect(apply).to_be_disabled()
        q('#mi-prepare').press('Enter')
        ready = q('#mi-ready')
        expect(ready).to_contain_text(f'1 replacement · {rescored} cues rescored', timeout=25000)
        slots = '95' if small else '40,455'
        expect(ready).to_contain_text(f'{slots} slots in {universe} universes')
        expect(q('#mi-proof')).to_contain_text(f'{len(spans)} assignments · 2 muted fixtures')
        expect(apply).to_be_enabled()
        ready.evaluate('e => e.scrollIntoView({block:"center"})')

    prepare()
    capture('prepared')
    report = json.loads(download('#mi-spare-report', 'request.json'))
    verify_report(report, before, target, universe, spans)
    q('#mi-spare-sheet').click()
    sheet = page.frame_locator('#mi-crew iframe')
    expect(q('#mi-sheet-print')).to_be_enabled()
    expect(sheet.locator('tbody tr')).to_have_count(len(spans))
    expect(sheet.locator('article')).to_contain_text(f'U{universe}.448–512')
    capture('crew-sheet')
    saved = download('#mi-sheet-save', 'equipment.html').decode('utf-8')
    assert all(f'U{universe}.{n}' in saved for n in (482, 494)) and 'Smoke rings' in saved
    assert '<script' not in saved and 'Output muted' in saved
    q('#mi-sheet-close').click()
    expect(q('#mi-crew')).to_have_count(0)
    review = json.loads(download('#mi-save-review', 'review.cad.json'))
    assert review['format'] == 'open-ambilight/cad-review-4'
    ((source, plan),) = review['production']['adaptations']
    assert set(plan) == {'key', 'spare', 'routes', 'acknowledged'}
    assert source == head['id'] and plan['key'] == WASH and plan['spare'] == position
    assert sorted(plan['acknowledged']) == keys
    assert len(plan['routes']) == len(spans)
    assert {(r['first'], r['attribute'], r['to']) for r in plan['routes']} == {
        (i, key, target) for i, key in spans
    }
    q('#dialog footer [data-act=close]').click()
    assert save() == before, 'Planning a fixture changed the current rig'

    def resume():
        upload('#mi-resume-review', 'Review.cad.json', review)
        expect(q('#mi-review-state')).to_contain_text('Restored drawing choices', timeout=25000)
        expect(picks).to_have_count(1)
        expect(apply).to_be_disabled()
        expect(q('#mi-virtual')).not_to_be_checked()

    drawings(returned, original)
    broken = deepcopy(review)
    broken['production']['adaptations'][0][1]['spare']['start'] -= 1
    upload('#mi-resume-review', 'Tampered.cad.json', broken)
    expect(q('#mi-review-state')).to_contain_text('damaged', timeout=25000)
    expect(picks).to_have_count(0)
    resume()
    picks.locator('[data-edit-adaptation]').press('Enter')
    expect(dialog).to_be_visible()
    check_position()
    expect(spare).to_be_checked()
    expect(stage).to_be_enabled()
    for route in routes.all():
        expect(route).to_have_value(target)
    capture('restored')
    q('#mi-adapt-close').press('Enter')
    expect(dialog).to_be_hidden()
    prepare()
    assert json.loads(download('#mi-spare-report')) == report
    print('PASS planning-only equipment request, v4 review, rejected tamper and exact restoration.')

    audition = q('#mi-audition')
    if not audition.evaluate('e => e.open'):
        q('#mi-impact').click()
    cue = q('#mi-cue')
    cue.select_option('main/0')
    expect(q('#mi-delta')).to_contain_text('50 released', timeout=25000)
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled(timeout=25000)
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    q('#mi-channels > summary').click()
    q('#mi-channel-filter').select_option('all')
    search = q('#mi-channel-search')
    checked = 0

    def channels(number, virtual):
        nonlocal checked
        status = q('#mi-channel-status')
        expect(status).to_contain_text(before['cues'][number - 1]['name'] + ' · +', timeout=25000)
        expect(status).to_contain_text('virtual replacements on' if virtual else 'replacements muted')
        label = 'virtual' if virtual else 'muted'

        def csv_rows(u, size):
            nonlocal checked
            search.fill(f'U{u}')
            expect(q('#mi-channel-count')).to_contain_text(f'of {size}')
            raw = download('#mi-channel-export', f'cue-{number}-{label}-U{u}.csv')
            rows = list(csv.DictReader(StringIO(raw.decode('utf-8-sig'))))
            assert len(rows) == size and {int(r['Universe']) for r in rows} == {u}
            assert {float(r['Cue or step']) for r in rows} == {call(before, number)}
            if number == 1:
                assert all(float(r['Elapsed seconds']) == 0 for r in rows)
            checked += size
            return rows

        prior = csv_rows(1, 80 if small else 455)
        added = csv_rows(universe, 65)
        assert [int(r['Channel']) for r in prior] == list(range(1, len(prior) + 1))
        assert [int(r['Channel']) for r in added] == list(range(START, 513))
        enabled = 'Yes' if virtual else 'No'
        for i, r in enumerate(prior):
            f = before['fixtures'][i // 65]
            assert r['Before ID'] == f['id'] and r['Before enabled'] == ('Yes' if f['enabled'] else 'No')
            if i < 15:
                assert r['After ID'] == head['id'] and r['After enabled'] == enabled
                assert r['Status'].startswith('Remapped')
                if not virtual:
                    assert r['After byte'] == '0'
            elif i < 65:
                assert r['Status'] == 'Released' and r['After ID'] == r['After byte'] == ''
            else:
                for key in ('ID', 'enabled', 'slot', 'function', 'byte'):
                    assert r['Before ' + key] == r['After ' + key], r
        assert prior[7]['After byte'] == ('22' if virtual else '0')
        for i, r in enumerate(added):
            assert r['Status'] == 'Added' and r['Before ID'] == r['Before byte'] == ''
            assert r['After ID'] == target and r['After enabled'] == enabled
            assert int(r['After slot']) == i + 1 and r['After function'] == prior[i]['Before function']
            if not virtual:
                assert r['After byte'] == '0'
        for rows, side, on in [(prior, 'Before', True), (added, 'After', virtual)]:
            byte = side + ' byte'
            assert rows[34][side + ' function'] == 'Fixed gobo'
            assert int(rows[34][byte]) == (GOBO[number] if on else 0), (number, rows[34])
            assert int(rows[46][byte]) * 256 + int(rows[47][byte]) == (round(0.37 * 65535) if on else 0)
        return [r['Before byte'] for r in prior]

    muted = channels(1, False)
    q('#mi-virtual').check()
    assert channels(1, True) == muted
    q('#mi-age').fill('500')
    for number in list(GOBO)[1:]:
        if number > len(before['cues']):
            break
        cue.select_option(f'main/{number - 1}')
        channels(number, True)
        if number == (3 if small else 10):
            search.fill(f'U{universe}.482')
            q('button.mi-channel-row').first.click()
            detail = q('#mi-channel-detail .mi-channel-sides > div').last
            for text in ('Fixed gobo', 'Protected', 'Transfer history', 'U1.035', f'U{universe}.482'):
                expect(detail).to_contain_text(text)
            detail.scroll_into_view_if_needed()
            capture('transfer')
    print(f'PASS {checked:,} CSV rows, virtual versus muted, gobo inheritance, releases and 16-bit framing.')

    def commit():
        apply.click()
        expect(q('#dialog')).to_be_hidden()
        after = save()
        q('#undo').click()
        assert save() == before, 'Undo left the spare or lost programming'
        q('#redo').click()
        assert save() == after, 'Redo changed the muted rig or its programming'
        return after

    after = commit()
    expected = verify_commit(before, after, target, universe)
    if evidence:
        (evidence / 'muted.show.json').write_text(json.dumps(after, ensure_ascii=False), encoding='utf-8')
    load(before)
    load(after)
    revised = export(files, 'exportMvr')
    if evidence:
        (evidence / 'revised.mvr').write_bytes(revised)
    verify_mvr(revised, after, universe)
    if cross_read:
        cross_check(original, revised, target, universe, evidence)
    drawings(revised, revised)
    expect(q('#mi-summary')).to_contain_text(f'{count + 1} verified fixtures · 0 to update')
    q('#dialog footer [data-act=close]').click()
    assert save() == after
    print(f'PASS exact muted commit, undo, redo, native reopen and {count + 1}-fixture MVR round trip.')
    if not small:
        load(before)
        drawings(returned, original)
        resume()
        q('#mi-score').select_option('ice')
        prepare(32)
        verify_rescore(expected, commit())
        print('PASS 32-cue style regeneration with transferred programming and human edits intact.')
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--evidence', type=Path)
    parser.add_argument('--cross-read', action='store_true', help='Verify both MVR exports with pymvr and pygdtf')
    args = parser.parse_args()
    parsed = urlsplit(args.url)
    if (
        not __debug__
        or parsed.scheme not in ('http', 'https')
        or parsed.username is not None
        or parsed.hostname not in ('localhost', '127.0.0.1', '::1')
        or parsed.query
        or parsed.fragment
    ):
        parser.error('Use a loopback preview base URL and a Python interpreter with assertions enabled.')
    if args.evidence:
        args.evidence.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            for small in (True, False):
                evidence = args.evidence / ('local' if small else 'tour') if args.evidence else None
                if evidence:
                    evidence.mkdir(parents=True, exist_ok=True)
                page = browser.new_page(
                    viewport={'width': 1920, 'height': 1080},
                    locale='en-US',
                    service_workers='block',
                    reduced_motion='reduce',
                )
                try:
                    run(page, args.url.rstrip('/') + '/', evidence, small, args.cross_read)
                except Exception:
                    if evidence and not page.is_closed():
                        page.screenshot(path=evidence / 'failure.png')
                    raise
                finally:
                    page.context.close()
        finally:
            browser.close()
