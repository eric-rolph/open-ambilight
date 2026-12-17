"""Exercise two Nightfall substitutions and trace an edited cue across both.

Use a loopback Studio preview. No broker, output, external media or model is
required. --evidence saves UI captures, the review and paused U1 CSV exports.
"""
import argparse
from copy import deepcopy
import csv
from io import StringIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import revise
from smoke_mode_impact import WASH, swap_to_wash
from smoke_production_revision import operator_edits


# Fixture #1, two empty wheel lanes (#2 and #3) and a competing one (#5)
# are on the first universe. Cue numbers are one-based in this demo.
GOBO = {1: 24, 3: 24, 4: 0, 10: 44, 12: 0, 17: 24, 20: 0, 28: 94, 30: 0}


def endpoint(fixture, attr):
    """Rivale Extended selector addresses from the known first-universe patch."""
    start = fixture['dmxChannel']
    assert fixture['dmxUniverse'] == 1 and fixture['personality']['catalog'] == 'rivale-65'
    return dict(id=fixture['id'], name=fixture['name'], universe=1, start=start,
                mode='rivale-65', channel=start + {'fixedGobo': 34, 'blade1a': 46}[attr])


def expected_show(before, *, second=False):
    """Account for every field, including each authored release and earlier step."""
    result = deepcopy(before)
    source = 1 if second else 0
    head = result['fixtures'][source]
    primary = 3 if second else 1
    receivers = (primary,) if second else (primary, 2)
    head['personality'] = next(f['personality'] for f in result['fixtures']
                               if f['personality'].get('catalog') == WASH)
    for index in (source, *receivers):
        fixture = result['fixtures'][index]
        assert fixture['enabled']
        fixture['enabled'] = False
    head['matchedPreview'] = True
    carried = []
    for i, cue in enumerate(result['cues'], 1):
        tracked = cue.get('tracking', {})
        for key, move in tracked.pop(head['id'], {}).items():
            assert key in ('fixedGobo', 'blade1a')
            carried.append((i, key))
            target = result['fixtures'][2 if i in (10, 12) else primary]
            lane = tracked.setdefault(target['id'], {})
            assert key not in lane
            prior = move.get('transfers', [])
            assert len(prior) == int(second)
            step = {'from': endpoint(before['fixtures'][source], key), 'to': endpoint(target, key),
                    'cue': cue['id'], 'first': i, 'attribute': key, 'kind': move['kind'],
                    'value': move['value'], 'owner': move['owner']}
            if 'callNumber' in cue:
                step['callNumber'] = cue['callNumber']
            if move.get('protected'):
                step['protected'] = True
            lane[key] = {**move, 'protected': True, 'transfers': [*prior, step]}
    starts = (1, 4, 17, 20, 28, 30) if second else (1, 4, 10, 12, 17, 20, 28, 30)
    assert sorted(carried) == [(1, 'blade1a'), *((i, 'fixedGobo') for i in starts)]
    return result


def verify_rescore(reference, scored):
    """Only explicitly regenerated layers can vary after changing the music style."""
    expected = deepcopy(reference)
    first = expected['cues'][0]['layers'][0]
    retained, = (layer for layer in scored['cues'][0]['layers'] if layer['id'] == first['id'])
    assert retained['level'] == first['level'] == .37
    assert retained['program']['fields']['level'] == 'operator'
    for i, (old, new) in enumerate(zip(expected['cues'], scored['cues'], strict=True), 1):
        assert old['layers'] != new['layers']
        assert any(layer.get('program', {}).get('origin') == 'assistant' for layer in new['layers'])
        old['layers'] = new['layers']
        old['program'].setdefault('fields', {})['layers'] = 'assistant'
        assert old == new, f'Unexpected programming changes on cue {i}'
    assert expected == scored, 'Rescore changed fields outside the approved cues'


def verify_frame(rows, before, number, virtual):
    """Test the actual CSV payload at one instant, including releases and fine bytes."""
    fixtures = before['fixtures']
    assert [int(r['Channel']) for r in rows] == list(range(1, 456))
    assert {r['Universe'] for r in rows} == {'1'}
    assert {int(r['Cue or step']) for r in rows} == {number}
    assert {r['Name'] for r in rows} == {before['cues'][number - 1]['name']}
    for offset, row in enumerate(rows):
        index = offset // 65
        fixture = fixtures[index]
        assert row['Before ID'] == fixture['id'] and row['Before enabled'] == 'Yes'
        assert int(row['Before slot']) == offset % 65 + 1
        if 15 <= offset < 65:
            assert row['Status'] == 'Released' and row['After ID'] == row['After byte'] == ''
            continue
        assert row['After ID'] == fixture['id'] and row['After slot'] == row['Before slot']
        if index:
            assert row['After function'] == row['Before function']
        muted = not virtual and index < 3
        assert row['After enabled'] == ('No' if muted else 'Yes')
        if muted:
            assert row['After byte'] == '0'
        elif index and offset not in (99, 111, 112, 164):
            assert row['After byte'] == row['Before byte'], (number, row)
        if not index:
            assert row['Status'].startswith('Remapped')
    assert rows[7]['After function'] == 'Steady open'
    assert int(rows[7]['After byte']) == (22 if virtual else 0)
    assert rows[34]['Before function'] == 'Fixed gobo'
    assert int(rows[34]['Before byte']) == GOBO[number], (number, rows[34])
    blade = round(.37 * 65535)
    assert int(rows[46]['Before byte']) * 256 + int(rows[47]['Before byte']) == blade
    if virtual:
        # U1.100 inherits the first pattern until cue 4. Cue 10 uses U1.165 instead.
        active = 2 if number == 10 else 1
        for target in (1, 2):
            gobo = rows[target * 65 + 34]
            assert gobo['After function'] == 'Fixed gobo' and gobo['Before byte'] == '0'
            assert int(gobo['After byte']) == (GOBO[number] if active == target else 0), (number, gobo)
        assert rows[111]['After function'] == 'Blade 1A' and rows[112]['After function'] == 'Blade 1A fine'
        assert int(rows[111]['After byte']) * 256 + int(rows[112]['After byte']) == blade
    return [r['Before byte'] for r in rows]


def verify_second_frame(rows, before, *, virtual):
    """The earlier wash is still muted. Only fixtures #2 and #4 are auditioned."""
    assert [int(r['Channel']) for r in rows] == [*range(1, 16), *range(66, 456)]
    assert {r['Universe'] for r in rows} == {'1'}
    assert {r['Cue or step'] for r in rows} == {'1'}
    by_channel = {int(r['Channel']): r for r in rows}
    for channel, row in by_channel.items():
        index, slot = divmod(channel - 1, 65)
        fixture = before['fixtures'][index]
        assert row['Before ID'] == fixture['id'] and int(row['Before slot']) == slot + 1
        assert row['Before enabled'] == ('Yes' if fixture['enabled'] else 'No')
        if index == 1 and slot >= 15:
            assert row['Status'] == 'Released' and row['After ID'] == row['After byte'] == ''
            continue
        assert row['After ID'] == fixture['id'] and row['After slot'] == row['Before slot']
        if index not in (1, 3):
            for field in ('function', 'enabled', 'byte'):
                assert row['Before ' + field] == row['After ' + field], row
        else:
            assert row['After enabled'] == ('Yes' if virtual else 'No')
            if not virtual:
                assert row['After byte'] == '0'
            elif index == 3 and channel not in (230, 242, 243):
                assert row['Before byte'] == row['After byte'], row
    assert by_channel[100]['Before byte'] == '14'  # Tunnel, after editing Smoke rings (24).
    assert by_channel[230]['Before byte'] == '0'
    assert by_channel[230]['After byte'] == ('14' if virtual else '0')
    assert by_channel[230]['After function'] == 'Fixed gobo'
    blade = round(.37 * 65535)
    assert int(by_channel[112]['Before byte']) * 256 + int(by_channel[113]['Before byte']) == blade
    assert int(by_channel[242]['After byte']) * 256 + int(by_channel[243]['After byte']) == (blade if virtual else 0)


def run(page, base, evidence):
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
        picker.value.set_files(dict(name=name, mimeType='application/json', buffer=json.dumps(content).encode()))

    def load(show):
        q('button.project').click()
        upload('#dialog [data-act=open]', 'Nightfall.show.json', show)
        expect(q('button.project span')).to_have_text(show['name'])
        assert save() == show

    def reopen(show):
        # A matching title alone cannot establish that the file was read.
        load({**before, 'name': 'Nightfall reload checkpoint'})
        load(show)

    before = operator_edits(save())
    assert len(before['fixtures']) == 400 and len(before['cues']) == 32
    head, primary, alternate, _, occupied = before['fixtures'][:5]
    unit = head['id']
    assert head['personality']['catalog'] == 'rivale-65'
    before['cues'][0]['tracking'][unit]['blade1a'] = dict(kind='move', value=.37, owner='operator', protected=True)
    original = export(files, 'exportMvr')
    load(before)
    returned = revise(original, swap_to_wash)
    if evidence:
        (evidence / '01 First light.show.json').write_text(json.dumps(before, ensure_ascii=False), encoding='utf-8')
        (evidence / '02 Original.mvr').write_bytes(original)
        (evidence / '03 Changed fixture.mvr').write_bytes(returned)
    expected = expected_show(before)

    def drawings(*, incoming=False, baseline=original):
        q(files).first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=importMvr]').click()
        data = returned if incoming else baseline
        picker.value.set_files(dict(name='Return.mvr', mimeType='application/zip', buffer=data))
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files(dict(name='Original.mvr', mimeType='application/zip', buffer=baseline))
        expect(q('#mi-ancestor')).to_contain_text('Original.mvr')
        if incoming:
            return
        expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 0 to update')
        if not q('#mi-production').evaluate('e => e.open'):
            q('#mi-production summary').first.click()

    apply = q('#mi-apply')
    prepare = q('#mi-prepare')
    picks = q('#mi-picks li')
    impact = q('#mi-mode-impact')
    dialog = q('#mi-adaptation')
    stage = q('#mi-stage-adaptation')

    def prepare_draft(count, muted=3, *, second=False):
        expect(apply).to_be_disabled()
        prepare.press('Enter')
        expect(q('#mi-ready')).to_contain_text(f'1 replacement · {count} cues rescored', timeout=25000)
        slots, assignments = ('40,340', 4) if second else ('40,390', 5)
        expect(q('#mi-ready')).to_contain_text(f'{slots} slots in 101 universes')
        expect(q('#mi-proof')).to_contain_text(f'{assignments} assignments · {muted} muted fixtures')
        expect(apply).to_be_enabled()

    def route(cue, attr='fixedGobo'):
        return dialog.locator(f'select[data-route][data-first="{cue}"][data-attr="{attr}"]')

    def inspect_wash(source):
        q('#mi-unit').select_option(source['id'])
        q('#mi-mode-review > details > summary').press('Enter')
        q('#mi-mode-search').fill(WASH)
        wash = q(f'#mi-mode-review [data-mode-key="{WASH}"]')
        expect(wash).to_have_attribute('data-fit', 'false')
        expect(wash.locator('[data-mode-choice]')).to_have_count(0)
        wash.locator('summary').press('Enter')
        wash.locator('[data-mode-inspect]').press('Enter')
        expect(impact).to_be_visible()
        expect(q('#mi-impact-stage')).to_be_hidden()

    def verify_choices(target):
        expect(dialog.locator('select[data-route]')).to_have_count(5)
        for first in (1, 10, 17, 28):
            expect(route(first)).to_have_value(target if first == 10 else primary['id'])
            expect(route(first).locator(f'option[value="{occupied["id"]}"]:enabled')).to_have_count(0)
        expect(route(1, 'blade1a')).to_have_value(primary['id'])
        expect(dialog).to_contain_text('U1.047 → U1.112')
        expect(dialog).to_contain_text('U1.035 → U1.100')
        if target == alternate['id']:
            expect(dialog).to_contain_text('U1.035 → U1.165')

    def verify_director():
        # No clipboard, model or network. Use known replies to exercise the
        # same constraint checks a touring operator sees after pasting JSON.
        routes = dialog.locator('select[data-route]')
        clear = dialog.get_by_role('button', name='Clear suggestions')
        pin = dialog.locator('.adapt-pin').first
        expect(pin).to_have_attribute('aria-pressed', 'false')
        pin.press('Enter')
        clear.press('Enter')
        expect(pin).to_have_attribute('aria-pressed', 'true')
        expect(route(1)).to_have_value(primary['id'])
        pin.press('Enter')
        clear.press('Enter')
        expect(route(1)).to_have_value('')
        expect(pin).to_be_disabled()
        route(10).select_option(alternate['id'])
        q('#mi-trade').press('Enter')
        for first in (1, 10, 17, 28):
            expect(route(first)).to_have_value((primary if first in (1, 17) else alternate)['id'])
        expect(route(1, 'blade1a')).to_have_value(primary['id'])
        clear.press('Enter')
        expect(route(10)).to_have_value(alternate['id'])
        expect(clear).to_be_hidden()
        direct = q('#mi-direct')
        direct.press('Enter')
        q('#mi-direction').fill('Keep the opening close to fixture #2. Hold the manual choice at cue 10.')
        q('#mi-import-route').press('Enter')
        reply = q('#mi-route-result')
        preview = q('#mi-read-route')
        accepted = {'r1': 2, 'r3': 2, 'r4': 2, 'r5': 2}
        for payload, warning in (
            ('{"r1":2,"r1":2}', 'only once'),
            (json.dumps({**accepted, 'r1': 5}), 'No choices changed'),
            (json.dumps({**accepted, 'r2': 2}), 'No choices changed'),
        ):
            reply.fill(payload)
            preview.press('Enter')
            expect(q('#mi-route-feedback')).to_contain_text(warning)
            assert routes.evaluate_all('items => items.map(e => e.value)') == ['', alternate['id'], '', '', '']
            expect(stage).to_be_disabled()
        reply.fill(json.dumps(accepted))
        preview.press('Enter')
        verify_choices(alternate['id'])
        expect(dialog.locator('.adapt-path').filter(has_text='Pasted')).to_have_count(4)
        expect(stage).to_be_disabled()
        capture('pasted-directions')
        clear.press('Enter')
        expect(route(10)).to_have_value(alternate['id'])
        direct.press('Enter')
        route(10).select_option('')
        suggest.press('Enter')
        verify_choices(primary['id'])
        print('PASS alternating fixtures, manual pin, rejected duplicate, occupied and pinned replies, editable pasted plan.')

    def compare_stages(name):
        if evidence:
            q('#mi-view-stage').click()
            expect(q('#mi-save-pair')).to_be_enabled(timeout=25000)
            q('#mi-impact').evaluate('e => e.scrollIntoView({block:"start"})')
            capture(name + '-3d')
            data = download('#mi-save-pair', name + '-pair.png')
            assert data.startswith(b'\x89PNG\r\n\x1a\n')
            q('#mi-view-plot').click()

    def verify_patch(prefix, *, changed):
        q('[data-act=patch]:visible').first.click()
        expect(q('.metrics').first).to_contain_text('40,390 channels' if changed else '40,440 channels')
        expect(q('.sheetheader')).to_contain_text('No patch conflicts')
        expect(q('[data-act="profiles:0"]')).to_contain_text('Rogue R2X Wash' if changed else 'Rivale Profile')
        for i in range(4):
            action = 'Enable' if changed and i < 3 else 'Mute'
            expect(q(f'[data-act="toggleFixture:{i}"]')).to_have_attribute('title', action)
        if evidence:
            expect(q('#toast')).to_be_hidden()
            capture(prefix + ('patch-applied' if changed else 'patch-undo'))
        q('[data-act=design]:visible').first.click()

    def apply_and_verify(reference, *, rescore=False):
        apply.click()
        expect(q('#dialog')).to_be_hidden()
        prefix = 'rescore-' if rescore else ''
        expect(q('#toast')).to_contain_text('Applied revision')
        capture(prefix + 'applied')
        after = save()
        if rescore:
            verify_rescore(reference, after)
        else:
            assert after == reference, 'Unexpected edits beyond the approved fixture, routes and mutes'
        verify_patch(prefix, changed=True)
        q('#undo').click()
        capture(prefix + 'undo')
        verify_patch(prefix, changed=False)
        assert save() == before, 'Undo lost the original tracking or fixture state'
        q('#redo').click()
        assert save() == after
        return after

    # A matching ID with an incompatible incoming GDTF requires deliberate retention.
    suggest = q('#mi-suggest-routes')
    acks = dialog.locator('input[type=checkbox][data-ack]')
    drawings(incoming=True)
    pair = q('select[data-pair="0"]')
    shortcut = q('[data-pair-adapt="0"]')
    expect(q('#mi-pair-status')).to_contain_text('399 verified by ID')
    expect(shortcut).to_be_hidden()
    expect(pair).to_have_value('')
    expect(apply).to_be_disabled()
    pair.evaluate('e => e.scrollIntoView({block:"center"})')
    capture('incoming')
    pair.select_option('skip')
    expect(shortcut).to_be_hidden()
    expect(q('#mi-retain')).not_to_be_checked()
    q('#mi-retain').evaluate('e => e.scrollIntoView({block:"center"})')
    capture('skip')
    q('#mi-retain').check()
    expect(q('#mi-pair-status')).to_contain_text('All rows reviewed')
    shortcut.evaluate('e => e.scrollIntoView({block:"center"})')
    capture('retain')
    shortcut.press('Enter')
    expect(dialog).to_be_visible()
    capture('studio-mount')
    suggest.press('Enter')
    verify_choices(primary['id'])
    verify_director()
    for ack in acks.all():
        ack.check()
    stage.press('Enter')
    expect(picks).to_have_attribute('data-mode-key', WASH)
    prepare_draft(0, muted=2)
    picks.locator('[data-edit-adaptation]').press('Enter')
    route(10).select_option(alternate['id'])
    verify_choices(alternate['id'])
    stage.press('Enter')
    expect(dialog).to_be_hidden()
    prepare_draft(0)
    review = json.loads(download('#mi-save-review', '04 Nightfall.cad.json'))
    q('#dialog footer [data-act=close]').click()
    assert save() == before
    drawings(incoming=True)
    upload('#mi-resume-review', 'Review.cad.json', review)
    expect(q('#mi-review-state')).to_contain_text('Restored drawing choices', timeout=25000)
    expect(q('#mi-virtual')).not_to_be_checked()
    prepare_draft(0)
    apply.click()
    expect(q('#dialog')).to_be_hidden()
    applied = save()
    assert applied == expected, 'Incoming wash changed more than the reviewed assignments'
    if evidence:
        (evidence / '05 Muted.show.json').write_text(json.dumps(applied, ensure_ascii=False), encoding='utf-8')
    q('#undo').click()
    assert save() == before
    print('PASS incoming GDTF retained Studio mount. Cancel, resume, exact muted commit and undo.')

    # Keep the imported MVR identical to the baseline to isolate the requested swap.
    drawings()
    inspect_wash(head)
    capture('review')
    adapt = q('#mi-adapt')
    adapt.press('Enter')
    expect(dialog).to_be_visible()
    expect(stage).to_be_disabled()
    suggest.press('Enter')
    verify_choices(primary['id'])
    expect(stage).to_be_disabled()
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    expect(impact).to_be_visible()
    expect(picks).to_have_count(0)
    adapt.press('Enter')
    expect(route(1)).to_have_value('')
    expect(route(1, 'blade1a').locator(f'option[value="{occupied["id"]}"]')).to_have_count(1)
    expect(route(1)).to_have_accessible_name('Cue 1–3 · Fixed gobo destination')
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width
        for control in (route(1), suggest, stage, q('#mi-adapt-close')):
            assert control.evaluate('e => { const r = e.getBoundingClientRect(); '
                                    'return r.left >= -1 && r.right <= innerWidth + 1 && r.width > 0; }'), width
        if width == 390:
            capture('narrow-adaptation')
    page.set_viewport_size(dict(width=1920, height=1080))
    capture('before-suggestions')
    suggest.press('Enter')
    verify_choices(primary['id'])
    capture('suggested')
    ack_keys = acks.evaluate_all("acks => acks.map(e => e.dataset.ack)")
    assert set(ack_keys) == {'layer.iris', 'layer.frost', 'layer.focusDistance', 'rehearsal'}
    for ack in acks.all():
        expect(ack).not_to_be_checked()
        expect(stage).to_be_disabled()
        ack.press('Space')
    expect(stage).to_be_enabled()
    route(10).select_option('')
    expect(stage).to_be_disabled()
    route(10).select_option(primary['id'])
    stage.press('Enter')
    expect(dialog).to_be_hidden()
    expect(impact).to_be_hidden()
    expect(picks).to_have_count(1)
    expect(picks).to_have_attribute('data-mode-key', WASH)
    prepare_draft(0, muted=2)
    print('PASS keyboard, phone widths, cancellation, occupied lanes and required decisions.')

    # A second destination, only for Refraction and its release, invalidates the prepared draft.
    edit = picks.locator('[data-edit-adaptation]')
    edit.press('Enter')
    verify_choices(primary['id'])
    route(10).select_option(alternate['id'])
    # A later suggestion must never overwrite the user's chosen receiver.
    suggest.press('Enter')
    verify_choices(alternate['id'])
    expect(dialog.locator('[role=status]')).to_contain_text('3 fixtures stay muted')
    capture('rerouted')
    stage.press('Enter')
    expect(dialog).to_be_hidden()
    expect(apply).to_be_disabled()
    expect(picks).to_contain_text(f'5 assignments → {primary["name"]}, {alternate["name"]}')
    expect(q('#mi-mute')).to_contain_text('receiving fixtures stay muted')
    for receiving in (primary, alternate):
        q('#mi-unit').select_option(receiving['id'])
        expect(q('#mi-mode')).to_be_disabled()
        expect(q('#mi-add-mode')).to_be_disabled()
    q('#mi-unit').select_option(unit)
    expect(q('#mi-include-production')).to_be_checked()
    picks.evaluate('e => e.scrollIntoView({block:"center"})')
    capture('staged')
    draft = json.loads(download('#mi-save-review', 'Nightfall.cad.json'))
    assert draft['format'] == 'open-ambilight/cad-review-3'
    production = draft['production']
    assert production['choices'] == [[unit, WASH]]
    (fixture, plan), = production['adaptations']
    assert fixture == unit and plan['key'] == WASH
    assert sorted(plan['acknowledged']) == sorted(ack_keys)
    assert len(plan['routes']) == 5
    assert {(r['first'], r['attribute'], r['to']) for r in plan['routes']} == {
        (1, 'blade1a', primary['id']),
        *((i, 'fixedGobo', alternate['id'] if i == 10 else primary['id']) for i in (1, 10, 17, 28)),
    }
    q('#dialog footer [data-act=close]').click()
    assert save() == before

    def resume():
        upload('#mi-resume-review', 'Saved.cad.json', draft)
        expect(q('#mi-review-state')).to_contain_text('Restored drawing choices', timeout=25000)
        expect(picks).to_have_count(1)
        expect(apply).to_be_disabled()
        expect(q('#mi-virtual')).not_to_be_checked()

    drawings()
    broken = deepcopy(draft)
    broken['production']['adaptations'][0][1]['routes'][0]['to'] = unit
    upload('#mi-resume-review', 'Tampered.cad.json', broken)
    expect(q('#mi-review-state')).to_contain_text('damaged', timeout=25000)
    expect(picks).to_have_count(0)
    resume()
    edit.press('Enter')
    verify_choices(alternate['id'])
    expect(stage).to_be_enabled()
    route(10).select_option(primary['id'])
    q('#mi-adapt-close').press('Enter')
    expect(dialog).to_be_hidden()
    prepare_draft(0)
    q('#mi-ready').evaluate('e => e.scrollIntoView({block:"center"})')
    capture('prepared')
    print('PASS per-span override, stale approval cleared, rejected tampering and restored version 3 review.')

    audition = q('#mi-audition')
    cue = q('#mi-cue')
    search = q('#mi-channel-search')

    def inspect_channels():
        if not audition.evaluate('e => e.open'):
            q('#mi-impact').click()
        cue.select_option('main/0')
        expect(q('#mi-delta')).to_contain_text('50 released', timeout=25000)
        q('#mi-start').click()
        expect(q('#mi-step')).to_be_enabled(timeout=25000)
        expect(q('#mi-seconds')).to_have_text('+0.000 s')
        q('#mi-channels > summary').click()
        q('#mi-channel-filter').select_option('all')
        search.fill('U1')

    def channels(number, virtual, *, second_show=None):
        label = 'virtual replacements on' if virtual else 'replacements muted'
        status = q('#mi-channel-status')
        expect(status).to_contain_text(before['cues'][number - 1]['name'] + ' · +', timeout=25000)
        expect(status).to_contain_text(label, timeout=25000)
        expect(q('#mi-channel-count')).to_contain_text('of 405' if second_show else 'of 455')
        expect(q('#mi-channel-export')).to_be_enabled(timeout=25000)
        filename = f'cue-{number}-virtual.csv' if virtual else f'cue-{number}-muted.csv'
        if second_show:
            filename = 'transfer-2-' + filename
        rows = list(csv.DictReader(StringIO(download('#mi-channel-export', filename).decode('utf-8-sig'))))
        if number == 1:
            assert all(float(row['Elapsed seconds']) == 0 for row in rows)
        if second_show:
            verify_second_frame(rows, second_show, virtual=virtual)
            return [r['Before byte'] for r in rows]
        return verify_frame(rows, before, number, virtual)

    inspect_channels()
    muted = channels(1, False)
    q('#mi-virtual').check()
    assert channels(1, True) == muted, 'Virtual rehearsal changed the Studio frame'
    q('#mi-age').fill('500')
    for number in list(GOBO)[1:]:
        cue.select_option(f'main/{number - 1}')
        channels(number, True)
        if number == 10:
            search.fill('U1.165')
            q('button.mi-channel-row').first.click()
            detail = q('#mi-channel-detail .mi-channel-sides > div').last
            for label in ('Fixed gobo', 'Cue 10', 'Abstract square', 'Protected', 'Next instruction · Cue 12',
                          'Operator', 'Transfer history', 'U1.035', 'U1.165', 'Unlocked'):
                expect(detail).to_contain_text(label)
            detail.scroll_into_view_if_needed()
            capture('refraction')
            compare_stages('refraction')
            search.fill('U1')
    print('PASS 4,550 exported channel rows, U1.100 and U1.165 gobo spans and releases, 16-bit framing.')

    first_pass = apply_and_verify(expected)
    q('#undo').click()
    assert save() == before
    drawings()
    resume()
    q('#mi-score').select_option('ice')
    prepare_draft(32)
    if evidence:
        if not audition.evaluate('e => e.open'):
            q('#mi-impact').click()
        cue.select_option('main/27')
        q('#mi-virtual').check()
        q('#mi-age').fill('500')
        expect(q('#mi-delta')).to_contain_text('50 released', timeout=25000)
        compare_stages('rescored')
    apply_and_verify(expected, rescore=True)
    print('PASS exact muted commit, 32-cue artistic rescore with protections, undo and redo.')

    def tracking(number):
        q('[data-act=cues]:visible').first.click()
        q('[data-act=tracking]:visible').click()
        q('#tk-find').fill(str(number))
        expect(q('#tk-fixture')).to_have_value(str(number - 1))
        q('[data-t-bank=wheels]').click()

    def select_cell(number, attr='fixedGobo'):
        q(f'[data-t-index="{number - 1}"] [data-t-lane="{attr}"]').click()
        expect(q('#tk-title')).to_contain_text(f'Q{number:02}')

    def history(*terms):
        section = q('#tk-transfers')
        expect(section).to_be_visible()
        if not section.evaluate('e => e.open'):
            section.locator('summary').press('Enter')
        listing = q('#tk-transfer-list')
        expect(listing).to_be_visible()
        for term in terms:
            expect(listing).to_contain_text(term)
        section.evaluate('e => e.scrollIntoView({block:"center"})')
        return listing.inner_text()

    # Read a saved show after a different show has been loaded. The selected
    # value is inherited on cue 2. Editing the source must retain the trail.
    reopen(first_pass)
    tracking(2)
    select_cell(2)
    expect(q('#tk-origin')).to_contain_text('Smoke rings')
    expect(q('#tk-jump')).to_contain_text('From Q01')
    history('Inherited from Q01', head['name'], primary['name'], 'U1.035', 'U1.100', 'Smoke rings')
    expect(q('#tk-transfer-list li')).to_have_count(1)
    capture('inherited-wheel')
    select_cell(4)
    expect(q('#tk-origin')).to_contain_text('Release')
    history('Stored at Q04', 'U1.035', 'U1.100', 'Release', 'Cue 4', 'Unlocked')
    select_cell(4, 'indexedGobo')
    expect(q('#tk-transfers')).to_be_hidden()
    select_cell(2)
    q('#tk-jump').click()
    expect(q('#tk-title')).to_contain_text('Q01')
    expect(q('#tk-protect')).to_be_checked()
    tunnel = q('[data-t-slot="rivale-65:1"]')
    expect(tunnel).to_contain_text('DMX 14')
    tunnel.click()
    q('#tk-save').click()
    expect(q('#dialog')).to_be_hidden()
    edited = deepcopy(first_pass)
    edited['cues'][0]['tracking'][primary['id']]['fixedGobo']['value'] = 'rivale-65:1'
    assert save() == edited, 'A wheel edit changed the previous transfer or another cue'
    q('#undo').click()
    assert save() == first_pass
    q('#redo').click()
    assert save() == edited
    print('PASS reopened transfer, inherited wheel, release, unrelated lane and in-place operator edit.')

    # Work only in the disconnected Studio session. Re-enable just the
    # reviewed recipient for a second equipment revision at its current patch.
    q('[data-act=patch]:visible').first.click()
    enable = q('[data-act="toggleFixture:1"]')
    expect(enable).to_have_attribute('title', 'Enable')
    enable.click()
    expect(enable).to_have_attribute('title', 'Mute')
    q('[data-act=design]:visible').first.click()
    second_input = deepcopy(edited)
    second_input['fixtures'][1]['enabled'] = True
    assert save() == second_input
    second_expected = expected_show(second_input, second=True)
    drawings(baseline=export(files, 'exportMvr'))
    inspect_wash(primary)
    q('#mi-impact-search').fill('U1.035')
    expect(impact.locator('li details[open]')).to_have_count(6)
    expect(impact.locator('li').first).to_contain_text('Tunnel')
    expect(impact.locator('li details').first).to_contain_text('Smoke rings')
    capture('second-impact')
    report = json.loads(download('#mi-mode-report', 'second-impact.json'))
    traced = [step for row in report['impact']['rows'] for step in row.get('transfers', [])]
    assert len(traced) == 7
    assert sum('U1.035' in step['route'] and 'U1.100' in step['route'] for step in traced) == 6
    assert sum('U1.047' in step['route'] and 'U1.112' in step['route'] for step in traced) == 1
    assert sum('Release' in step['detail'] for step in traced) == 3
    adapt.press('Enter')
    expect(dialog).to_be_visible()
    expect(dialog.locator('select[data-route]')).to_have_count(4)
    fourth = before['fixtures'][3]
    for control in (route(1, 'blade1a'), route(1), route(17), route(28)):
        control.select_option(fourth['id'])
    expect(dialog).to_contain_text('U1.100 → U1.230')
    expect(dialog).to_contain_text('U1.112 → U1.242')
    for ack in acks.all():
        ack.check()
    stage.press('Enter')
    expect(dialog).to_be_hidden()
    prepare_draft(0, muted=2, second=True)
    inspect_channels()
    muted = channels(1, False, second_show=second_input)
    q('#mi-virtual').check()
    assert channels(1, True, second_show=second_input) == muted
    search.fill('U1.230')
    q('button.mi-channel-row').first.click()
    detail = q('#mi-channel-detail .mi-channel-sides > div').last
    for label in ('Fixed gobo', 'Tunnel', 'Protected', 'Next instruction · Cue 4', 'Transfer history',
                  'U1.035', 'U1.100', 'U1.230', 'Smoke rings'):
        expect(detail).to_contain_text(label)
    detail.scroll_into_view_if_needed()
    capture('second-rehearsal')
    apply.click()
    expect(q('#dialog')).to_be_hidden()
    final = save()
    assert final == second_expected, 'Second substitution lost earlier instructions or changed unrelated fields'
    q('#undo').click()
    assert save() == second_input
    q('#redo').click()
    assert save() == final
    if evidence:
        (evidence / '06 Two transfers.show.json').write_text(json.dumps(final, ensure_ascii=False), encoding='utf-8')
    reopen(final)
    tracking(4)
    select_cell(2)
    expect(q('#tk-origin')).to_contain_text('Tunnel')
    trail = history(head['name'], primary['name'], fourth['name'], 'U1.035', 'U1.100', 'U1.230',
                    'Smoke rings', 'Tunnel')
    expect(q('#tk-transfer-list li')).to_have_count(2)
    assert trail.index('U1.035') < trail.index('U1.100') < trail.index('U1.230')
    assert trail.index('Smoke rings') < trail.index('Tunnel')
    capture('two-transfers')
    q('[data-t-bank=blades]').click()
    q('#tk-blade').select_option('blade1a')
    select_cell(2, 'blade1a')
    history('U1.047', 'U1.112', 'U1.242', '37%')
    capture('two-transfers-blade')
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    page.keyboard.press('Control+k')
    q('#sa-lines').fill('cue 2 fixture 4 fixedgobo 3 only')
    q('#sa-review').click()
    expect(q('#sa-error')).to_contain_text(re.compile('protected fixedgobo', re.I))
    expect(q('#sa-apply')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    assert save() == final
    assert not errors, errors
    print('PASS 810 more channel rows, edited wheel and blade across two transfers, undo/redo, reopen, '
          'blocked assistant overwrite. No writes or page errors.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    parsed = urlsplit(args.url)
    if (not __debug__ or parsed.scheme not in ('http', 'https') or parsed.username is not None
            or parsed.hostname not in ('localhost', '127.0.0.1', '::1') or parsed.query or parsed.fragment):
        parser.error('Use a loopback preview base URL and a Python interpreter with assertions enabled.')
    if args.evidence:
        args.evidence.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            page = browser.new_page(viewport=dict(width=1920, height=1080), locale='en-US',
                                    service_workers='block', reduced_motion='reduce')
            run(page, args.url.rstrip('/') + '/', args.evidence)
        finally:
            browser.close()
