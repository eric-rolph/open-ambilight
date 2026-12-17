"""Rehearse a transferred beam on a two-unit stage and a 400-unit tour.

Use a loopback Studio preview. --evidence DIR saves the paused channel reads,
the drawings, editable review, screenshots and muted shows for both rigs.
"""

import argparse
import csv
import json
import math
from copy import deepcopy
from io import StringIO
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from smoke_cad_adapt import GOBO, verify_rescore
from smoke_cad_pairing import revise
from smoke_cad_spare import POSITION, START, rehearsal, small_return, verify_commit
from smoke_mode_impact import swap_to_wash


def words(data):
    return tuple(int.from_bytes(data[i:i + 2], 'big') for i in (0, 2))


def hit(data, x, height, depth):
    """Independently project a level overhead Rivale's 540°/270° DMX words onto the deck."""
    pan, tilt = (math.radians((n / 65535 - .5) * span) for n, span in zip(words(data), (540, 270)))
    assert abs(tilt) < math.pi / 2
    throw = height * math.tan(tilt)
    return x + math.sin(pan) * throw, depth - math.cos(pan) * throw


def check_commit(before, after, target, universe, point, corrected):
    """Strip exactly one protected aim and its cue-only boundary, then check all other fields."""
    base = deepcopy(after)
    first, second = base['cues'][:2]
    lane = first['tracking'][target]
    dx, dz = point[0] - POSITION['x'], point[1] - POSITION['depth']
    angles = (math.degrees(math.atan2(dx, -dz)),
              math.degrees(math.atan2(math.hypot(dx, dz), POSITION['height'])))
    assert abs(angles[0]) < 90
    for attr, angle, word, span in zip(('pan', 'tilt'), angles, words(corrected), (540, 270)):
        entry = lane.pop(attr)
        value = entry['value']
        assert entry == dict(kind='move', value=value, owner='operator', protected=True)
        assert math.isclose(value, angle, abs_tol=1e-6), (attr, value, angle)
        assert round((value / span + .5) * 65535) == word, (attr, value, word)
    assert second['tracking'].pop(target) == {
        attr: dict(kind='restore', value=None, owner='operator') for attr in ('pan', 'tilt')
    }
    if not second['tracking']:
        del second['tracking']
    verify_commit(before, base, target, universe)


def run(page, base, evidence, small):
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
    page.set_default_timeout(30000)
    expect.set_options(timeout=20000)
    page.goto(base + '?show=nightfall&mix=redrocks&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')
    expect(q('button.output')).to_have_text('Preview')
    files = '[data-act=files]:visible'

    def keep(name, data):
        if evidence and name:
            (evidence / name).write_bytes(data)
        return data

    def download(selector, name=None):
        with page.expect_download() as result:
            q(selector).click()
        return keep(name, result.value.path().read_bytes())

    def export(menu, action, name=None):
        q(menu).first.click()
        data = download(f'#dialog [data-act={action}]', name)
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def save(name=None):
        return json.loads(export('button.project', 'save', name))

    def upload(selector, name, data, mime='application/json'):
        with page.expect_file_chooser() as picker:
            q(selector).click()
        picker.value.set_files(dict(name=name, mimeType=mime, buffer=data))

    before = rehearsal(save(), small)
    head, venue = before['fixtures'][0], before['venue']
    mount = (head['x'] * venue['width'], (1 - head['y']) * venue['height'], head['depth'] * venue['depth'])
    universe = 2 if small else 102
    q('button.project').click()
    upload('#dialog [data-act=open]', 'original.show.json', json.dumps(before).encode())
    expect(q('#dialog')).to_be_hidden()
    assert save('original.show.json') == before
    original = export(files, 'exportMvr', 'original.mvr')
    returned = keep('return.mvr', revise(original, small_return if small else swap_to_wash))
    apply = q('#mi-apply')

    def drawings():
        q(files).first.click()
        upload('#dialog [data-act=importMvr]', 'return.mvr', returned, 'application/zip')
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files(dict(name='original.mvr', mimeType='application/zip', buffer=original))
        expect(q('#mi-ancestor')).to_contain_text('original.mvr')

    def prepare(rescore=False):
        expect(apply).to_be_disabled()
        if rescore:
            q('#mi-score').select_option('ice')
        q('#mi-prepare').press('Enter')
        expect(q('#mi-ready')).to_contain_text(f'1 replacement · {32 if rescore else 0} cues rescored')
        expect(apply).to_be_enabled()

    drawings()
    q('select[data-pair="0"]').select_option('skip')
    q('#mi-retain').check()
    q('[data-pair-adapt="0"]').press('Enter')
    q('#mi-add-spare').press('Enter')
    for key, value in dict(POSITION, universe=universe, start=START).items():
        q('#mi-spare-' + key).fill(str(value))
    q('#mi-update-spare').press('Enter')
    q('#mi-suggest-routes').press('Enter')
    routes = q('#mi-adaptation select[data-route]')
    expect(routes).to_have_count(2 if small else 5)
    target = routes.first.input_value()
    assert target and all(route.input_value() == target for route in routes.all())
    for check in q('#mi-adaptation input[data-ack]').all():
        check.check()
    q('#mi-stage-adaptation').press('Enter')
    expect(q('#mi-adaptation')).to_be_hidden()
    prepare()

    def expand(selector):
        if not q(selector).evaluate('e => e.open'):
            q(selector + ' > summary').click()

    beam = q('#mi-beam')
    distance = q('#mi-beam-distance')

    def audition():
        expect(q('#mi-virtual')).not_to_be_checked()
        q('#mi-beam-jump').click()
        expect(q('#mi-cue')).to_have_value('main/0')
        expect(q('#mi-virtual')).to_be_checked()
        expect(q('#mi-aim')).to_have_value('motor')
        q('#mi-start').click()
        expect(q('#mi-delta')).to_contain_text('50 released')
        expect(q('#mi-seconds')).to_have_text('+0.000 s')
        expect(beam).to_have_js_property('open', True)
        expect(q('#mi-beam-pair option')).to_have_count(1)
        expand('#mi-channels')
        q('#mi-channel-filter').select_option('all')

    def read(label, source=False):
        """Read the two independent patch locations, never Studio's internal frame objects."""
        u, count, start, side, unit = (1, 80 if small else 455, 1, 'Before', head['id']) if source else (
            universe, 65, START, 'After', target)
        expect(q('#mi-channel-status')).to_contain_text(before['cues'][0]['name'] + ' · +0.000 s')
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on')
        q('#mi-channel-search').fill(f'U{u}')
        expect(q('#mi-channel-count')).to_contain_text(f'of {count} ')
        data = download('#mi-channel-export', f'{label}-U{u}.csv')
        rows = list(csv.DictReader(StringIO(data.decode('utf-8-sig'))))
        assert len(rows) == count
        for i, row in enumerate(rows[:65]):
            assert int(row['Universe']) == u and int(row['Channel']) == start + i
            assert int(row['Cue or step']) == 1 and float(row['Elapsed seconds']) == 0
            assert row[side + ' ID'] == unit and row[side + ' enabled'] == 'Yes'
        assert [r[side + ' function'] for r in rows[:4]] == ['Pan', 'Pan fine', 'Tilt', 'Tilt fine']
        result = bytes(int(row[side + ' byte']) for row in rows[:65])
        assert result[34] == GOBO[1] and int.from_bytes(result[46:48], 'big') == round(.37 * 65535)
        return result

    def capture(name):
        if evidence:
            beam.evaluate('e => e.scrollIntoView({block:"center"})')
            page.mouse.move(8, 8)
            page.screenshot(path=evidence / (name + '-1080.png'), scale='css')
            page.screenshot(path=evidence / (name + '.png'))
            beam.screenshot(path=evidence / (name + '-inspector.png'))

    audition()
    source = read('source', source=True)
    uncorrected = read('uncorrected')
    origin = hit(source, *mount)
    drift = math.dist(origin, hit(uncorrected, **POSITION))
    assert drift > 1
    expected = f'{drift:.2f} m apart'
    expect(distance).to_contain_text(expected)
    expect(q('#mi-beam-pair')).to_contain_text(head['name'] + ' → Spare · ' + head['name'])
    capture('drift')
    fit = q('#mi-beam-fit')
    fit.click()
    capture('detail')
    fit.click()
    deck = q('#mi-beam-deck')
    deck.click()
    for field, length in (('x', 'width'), ('depth', 'depth')):
        value = float(q('#mi-beam-' + field).input_value())
        assert abs(value - venue[length] / 2) < .2, (field, value)
    expect(q('#mi-beam-hold')).to_be_enabled()
    q('#mi-beam-x').fill(str(venue['width'] + 1))
    expect(q('#mi-beam-hold')).to_be_disabled()
    q('#mi-beam-match').click()
    point = tuple(float(q('#mi-beam-' + key).input_value()) for key in ('x', 'depth'))
    assert math.dist(origin, point) < .002, (origin, point)
    expect(q('#mi-beam-hold')).to_be_enabled()
    fit.click()
    expect(fit).to_have_attribute('aria-pressed', 'true')
    expect(q('#mi-beam-corner')).to_contain_text('Origin')
    deck.click()
    assert float(q('#mi-beam-x').input_value()) < venue['width'] / 2 - 1
    q('#mi-beam-match').click()
    capture('matched')
    q('#mi-beam-hold').click()
    expect(distance).to_contain_text('0.00 m apart')
    expect(apply).to_be_enabled()
    capture('aligned')
    fit.click()
    expect(fit).to_have_attribute('aria-pressed', 'false')
    expect(q('#mi-beam-corner')).to_contain_text('Front left')
    expect(q('#mi-beam-hold')).to_be_disabled()
    expect(q('#mi-beam-remove')).to_be_enabled()
    expect(q('#mi-beam-status')).to_contain_text('Cue 1 · Target held')
    corrected = read('aligned')
    assert words(corrected) != words(uncorrected) and corrected[4:] == uncorrected[4:]
    assert read('aligned', source=True) == source
    miss = math.dist(origin, hit(corrected, **POSITION))
    assert miss < .002, (origin, point, miss)
    saved = download('#mi-save-review', 'review.cad.json')
    review = json.loads(saved)
    assert review['format'] == 'open-ambilight/cad-review-5'
    ((unit, plan),) = review['production']['adaptations']
    assert unit == head['id'] and plan['holds'] == [dict(index=0, to=target, x=point[0], depth=point[1])]
    request = json.loads(download('#mi-spare-report', 'request.json'))
    (spare,) = request['requests']
    assert spare['receiver']['id'] == target and request['status'] == 'planning'
    assert spare['deckTargetsM'] == [dict(cue='1', x=point[0], depth=point[1])]
    q('#mi-spare-sheet').click()
    table = page.frame_locator('#mi-crew iframe').locator('article table').last
    expect(table.locator('tbody tr td')).to_have_text(['1', f'{point[0]:.3f} m', f'{point[1]:.3f} m'])
    sheet = download('#mi-sheet-save', 'equipment.html').decode('utf-8')
    assert 'Output muted' in sheet and all(f'{n:.3f} m' in sheet for n in point)
    if evidence:
        printed = page.context.new_page()
        printed.set_content(sheet)
        printed.locator('article').screenshot(path=evidence / 'crew-sheet.png')
        printed.screenshot(path=evidence / 'crew-sheet-1080.png', scale='css')
        printed.close()
    q('#mi-sheet-close').click()
    q('#mi-beam-remove').click()
    expect(distance).to_contain_text(expected)
    assert read('removed') == uncorrected
    removed = json.loads(download('#mi-save-review'))
    assert removed['format'] == 'open-ambilight/cad-review-4'
    assert 'holds' not in removed['production']['adaptations'][0][1]
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    q('#mi-aim').select_option('design')
    expect(q('#mi-beam-editor')).to_be_hidden()
    q('#mi-beam-setup').click()
    expect(q('#mi-aim')).to_have_value('motor')
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    q('#mi-virtual').uncheck()
    expect(distance).to_contain_text('Muted preview')
    expect(q('#mi-beam-editor')).to_be_hidden()
    q('#dialog footer [data-act=close]').click()
    assert save() == before
    print(f'PASS {len(before["fixtures"])} fixtures, {drift:.3f} m to {miss * 1000:.2f} mm. '
          f'Pan/tilt {words(uncorrected)} to {words(corrected)}, removal restored all 65 slots.')

    def resume(rescore=False):
        drawings()
        if not rescore:
            damaged = deepcopy(review)
            damaged['production']['adaptations'][0][1]['holds'][0]['x'] += .5
            upload('#mi-resume-review', 'altered.cad.json', json.dumps(damaged).encode())
            expect(q('#mi-review-state')).to_contain_text('damaged')
            expect(q('#mi-picks li')).to_have_count(0)
        upload('#mi-resume-review', 'review.cad.json', saved)
        expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
        expect(q('#mi-virtual')).not_to_be_checked()
        prepare(rescore)
        audition()
        expect(q('#mi-beam-remove')).to_be_enabled()
        current = read('rescored' if rescore else 'restored')
        assert current[:4] == corrected[:4]
        if not rescore:
            assert current == corrected
            expect(distance).to_contain_text('0.00 m apart')
        apply.click()
        expect(q('#dialog')).to_be_hidden()
        expect(q('button.output')).to_have_text('Preview')
        after = save('rescored.show.json' if rescore else 'muted.show.json')
        assert not after['fixtures'][0]['enabled'] and not after['fixtures'][-1]['enabled']
        q('#undo').click()
        assert save() == before
        q('#redo').click()
        assert save() == after
        return after

    accepted = resume()
    check_commit(before, accepted, target, universe, point, corrected)
    print('PASS CAD v5, protected hold, cue 2 restore, muted apply and exact undo/redo.')
    if not small:
        q('#undo').click()
        assert save() == before
        verify_rescore(accepted, resume(True))
        print('PASS 32-cue rescore preserved the receiver hold and operator edits.')
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    parsed = urlsplit(args.url)
    if (not __debug__ or parsed.scheme not in ('http', 'https') or parsed.username is not None
            or parsed.hostname not in ('localhost', '127.0.0.1', '::1') or parsed.query or parsed.fragment):
        parser.error('Use a loopback preview base URL and a Python interpreter with assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            for small in (True, False):
                evidence = args.evidence / ('local' if small else 'tour') if args.evidence else None
                if evidence:
                    evidence.mkdir(parents=True, exist_ok=True)
                context = browser.new_context(viewport={'width': 1920, 'height': 1080}, locale='en-US',
                                              device_scale_factor=2 if evidence else 1,
                                              service_workers='block', reduced_motion='reduce')
                page = context.new_page()
                try:
                    run(page, args.url.rstrip('/') + '/', evidence, small)
                except Exception:
                    if evidence and not page.is_closed():
                        page.screenshot(path=evidence / 'failure.png')
                    raise
                finally:
                    context.close()
        finally:
            browser.close()
