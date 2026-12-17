"""Rehearse transferred aim and beam width on a two-unit stage and a 400-unit tour.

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


def zoom_word(data):
    return int.from_bytes(data[10:12], 'big')


def zoom_degrees(code):
    return 4 + 48 * code / 65535


def aperture(data):
    # Rivale extended slots 37–38 are reverse iris through 0xbfff.
    # Stop 128 on the primary frost wheel means 50%, not 128/255.
    iris = 1 - int.from_bytes(data[36:38], 'big') / 0xbfff
    assert 0 < iris <= 1 and data[45] == 0
    return iris, (0, 64, 128, 191, 255).index(data[44]) / 4


def projected_diameter(data, height):
    """Circular envelope normal to the optical axis, before blade or deck clipping."""
    iris, frost = aperture(data)
    # The Studio touring profile has a 210 mm lens, 266 mm ahead of the tilt pivot.
    tilt = math.radians((words(data)[1] / 65535 - .5) * 270)
    throw = height / math.cos(tilt) - .266
    angle = zoom_degrees(zoom_word(data))
    return .210 * iris + 2 * throw * (iris * math.tan(math.radians(angle / 2)) + frost * .065)


def required_zoom(data, point, diameter):
    """Inverse geometric solution from the mark, independently of the inspector or motor frame."""
    iris, frost = aperture(data)
    throw = math.hypot(point[0] - POSITION['x'], point[1] - POSITION['depth'], POSITION['height']) - .266
    tangent = ((diameter - .210 * iris) / (2 * throw) - frost * .065) / iris
    return 2 * math.degrees(math.atan(tangent))


def check_commit(before, after, target, universe, point, corrected, zoom=None):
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
    lanes = ['pan', 'tilt']
    if zoom is not None:
        entry = lane.pop('zoom')
        value = entry['value']
        assert entry == dict(kind='move', value=value, owner='operator', protected=True)
        expected_zoom = zoom_degrees(round((zoom - 4) * 65535 / 48))
        assert math.isclose(value, expected_zoom, abs_tol=1e-8), (value, expected_zoom)
        assert round((value - 4) * 65535 / 48) == zoom_word(corrected)
        lanes.append('zoom')
        for attr, expected in zip(('iris', 'frost'), aperture(corrected)):
            entry = lane.pop(attr)
            assert entry == dict(kind='move', value=entry['value'], owner='operator', protected=True)
            assert math.isclose(entry['value'], expected, abs_tol=1e-8), (attr, entry, expected)
            lanes.append(attr)
    assert second['tracking'].pop(target) == {
        attr: dict(kind='restore', value=None, owner='operator') for attr in lanes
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

    def read(label, source=False, cue=1, later=False):
        """Read the two independent patch locations, never Studio's internal frame objects."""
        u, count, start, side, unit = (1, 80 if small else 455, 1, 'Before', head['id']) if source else (
            universe, 65, START, 'After', target)
        name = before['cues'][cue - 1]['name']
        clock = q('#mi-seconds').inner_text()
        expect(q('#mi-channel-status')).to_contain_text(name + ' · ' + clock)
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on')
        q('#mi-channel-search').fill(f'U{u}')
        expect(q('#mi-channel-count')).to_contain_text(f'of {count} ')
        data = download('#mi-channel-export', f'{label}-U{u}.csv')
        rows = list(csv.DictReader(StringIO(data.decode('utf-8-sig'))))
        assert len(rows) == count
        for i, row in enumerate(rows[:65]):
            assert int(row['Universe']) == u and int(row['Channel']) == start + i
            assert int(row['Cue or step']) == cue
            elapsed = float(row['Elapsed seconds'])
            assert (elapsed > .9 if later else elapsed == 0)
            assert row[side + ' ID'] == unit and row[side + ' enabled'] == 'Yes'
        assert [r[side + ' function'] for r in rows[:4]] == ['Pan', 'Pan fine', 'Tilt', 'Tilt fine']
        assert [r[side + ' function'] for r in rows[10:12]] == ['Zoom', 'Zoom fine']
        assert [r[side + ' function'] for r in rows[36:38]] == ['Iris', 'Iris fine']
        assert [r[side + ' function'] for r in rows[44:46]] == ['Frost 1', 'Frost 2']
        result = bytes(int(row[side + ' byte']) for row in rows[:65])
        assert result[34] == GOBO[1] and int.from_bytes(result[46:48], 'big') == round(.37 * 65535)
        return result

    def later_frames(prefix):
        # Exercise the moving Sidelight keys and then sample well past the
        # incoming fade at cue 2. The width hold must not leak into that cue.
        q('#mi-age').fill('750' if small else '500')
        expect(q('#mi-seconds')).not_to_have_text('+0.000 s')
        middle = read(prefix + 'later', later=True)
        q('#mi-cue').select_option('main/1')
        expect(q('#mi-channel-status')).to_contain_text(before['cues'][1]['name'] + ' · +')
        following = read(prefix + 'cue2', cue=2, later=True)
        q('#mi-cue').select_option('main/0')
        q('#mi-start').click()
        expect(q('#mi-channel-status')).to_contain_text(before['cues'][0]['name'] + ' · +0.000 s')
        return middle, following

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
    if small:
        expect(q('#mi-beam-hold')).to_be_enabled()
    else:
        # The tour has an actual 80 cm riser over the center deck mark.
        expect(q('#mi-beam-hold')).to_be_disabled()
        expect(q('#mi-beam-angles')).to_contain_text('Tour · Artist riser at 0.80 m')
        expect(q('#mi-beam-nearby')).to_be_enabled()
        deck.click(position={'x': deck.bounding_box()['width'] * .27,
                             'y': deck.bounding_box()['height'] * .70})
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

    def crew(prefix='', diameter=None):
        request = json.loads(download('#mi-spare-report', prefix + 'request.json'))
        (spare,) = request['requests']
        assert spare['receiver']['id'] == target and request['status'] == 'planning'
        mark = dict(cue='1', x=point[0], depth=point[1])
        if diameter is not None:
            mark['diameter'] = diameter
        assert spare['deckTargetsM'] == [mark]
        q('#mi-spare-sheet').click()
        table = page.frame_locator('#mi-crew iframe').locator('article table').last
        values = [f'{n:.3f} m' for n in list(mark.values())[1:]]
        expect(table.locator('tbody tr td')).to_have_text(['1', *values])
        sheet = download('#mi-sheet-save', prefix + 'equipment.html').decode('utf-8')
        assert 'Output muted' in sheet and all(v in sheet for v in values)
        if evidence:
            printed = page.context.new_page()
            printed.set_content(sheet)
            printed.locator('article').screenshot(path=evidence / (prefix + 'crew-sheet.png'))
            printed.screenshot(path=evidence / (prefix + 'crew-sheet-1080.png'), scale='css')
            printed.close()
        q('#mi-sheet-close').click()

    crew()
    width = q('#mi-beam-diameter')
    delta = q('#mi-beam-width-delta')
    match = q('#mi-beam-match-size')
    hold = q('#mi-beam-hold')
    note = q('#mi-beam-size-note')

    def check_width(frame, diameter, zoom):
        # The first frame already uses the cue-entry iris and frost values.
        # Changing diameter must modify only the coarse and fine zoom slots.
        assert frame[:10] == corrected[:10] and frame[12:] == corrected[12:]
        assert zoom_word(frame) != zoom_word(corrected)
        assert zoom_word(frame) == round((zoom - 4) * 65535 / 48)
        measured = projected_diameter(frame, POSITION['height'])
        assert abs(measured - diameter) < .001, (diameter, measured)
        return measured

    def same_optics(actual, expected):
        for offset, attr in ((0, 'Pan'), (2, 'Tilt'), (10, 'Zoom'), (36, 'Iris'), (44, 'Frost')):
            assert actual[offset:offset + 2] == expected[offset:offset + 2], (attr, actual, expected)

    def match_width():
        moving, baseline_next = later_frames('aim-')
        assert zoom_word(moving) != zoom_word(corrected)
        assert aperture(moving) != aperture(corrected)
        original_width = projected_diameter(source, mount[1])
        aimed_width = projected_diameter(corrected, POSITION['height'])
        assert original_width - aimed_width > .2
        gap = f'Ø {original_width - aimed_width:.2f} m narrower'
        expect(delta).to_have_text(gap)
        expect(width).to_have_value('')
        fit.click()
        width.fill('0.1')
        expect(hold).to_be_disabled()
        expect(note).not_to_have_text('')
        capture('unattainable')
        # A manually entered larger diameter should give the operator a
        # different attainable zoom, then allow a return to the source.
        custom = round(original_width + .25, 3)
        width.fill(str(custom))
        expect(hold).to_be_enabled()
        if small:
            hold.click()
            expect(delta).to_contain_text('0.25 m wider')
            check_width(read('manual-width'), custom, required_zoom(corrected, point, custom))
        match.click()
        diameter = float(width.input_value())
        assert abs(diameter - original_width) < .001
        zoom = required_zoom(corrected, point, diameter)
        assert 4 < zoom < 52
        expected_zoom = zoom_degrees(round((zoom - 4) * 65535 / 48))
        expect(note).to_contain_text(f'{expected_zoom:.2f}°')
        capture('width-match')
        hold.click()
        expect(delta).to_have_text('Ø within 1 mm')
        expect(distance).to_contain_text('0.00 m apart')
        expect(apply).to_be_enabled()
        expect(hold).to_be_disabled()
        capture('width-aligned')
        sized = read('width')
        assert read('width', source=True) == source
        measured = check_width(sized, diameter, zoom)
        assert abs(measured - original_width) < .001, (original_width, measured)
        v6 = download('#mi-save-review', 'width-review.cad.json')
        sized_review = json.loads(v6)
        assert sized_review['format'] == 'open-ambilight/cad-review-6'
        ((unit, sized_plan),) = sized_review['production']['adaptations']
        assert unit == head['id'] and sized_plan == dict(
            plan, holds=[dict(plan['holds'][0], diameter=diameter)])
        crew('width-', diameter)
        locked, following = later_frames('width-')
        same_optics(locked, sized)
        assert following == baseline_next
        assert zoom_word(following) != zoom_word(sized)
        expect(delta).to_have_text('Ø within 1 mm')
        q('#mi-beam-clear-size').click()
        expect(width).to_have_value('')
        expect(hold).to_be_enabled()
        hold.click()
        expect(delta).to_have_text(gap)
        expect(distance).to_contain_text('0.00 m apart')
        assert read('cleared-width') == corrected
        cleared = json.loads(download('#mi-save-review', 'cleared-width.cad.json'))
        assert cleared == review
        assert 'diameter' not in json.loads(download('#mi-spare-report'))['requests'][0]['deckTargetsM'][0]
        print(f'PASS width {aimed_width:.5f} to {measured:.5f} m, reference {original_width:.5f} m. '
              f'Zoom {expected_zoom:.5f} degrees, word {zoom_word(sized)}. All 63 other slots unchanged.')
        return sized, v6, diameter, zoom

    sized, v6, diameter, zoom = match_width()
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

    def resume(with_width, rescore=False):
        prefix = 'width-' if with_width else ''
        expected_frame = sized if with_width else corrected
        data = v6 if with_width else saved
        drawings()
        if not rescore:
            damaged = json.loads(data)
            damaged['production']['adaptations'][0][1]['holds'][0]['diameter' if with_width else 'x'] += .5
            upload('#mi-resume-review', 'altered.cad.json', json.dumps(damaged).encode())
            expect(q('#mi-review-state')).to_contain_text('damaged')
            expect(q('#mi-picks li')).to_have_count(0)
        upload('#mi-resume-review', 'review.cad.json', data)
        expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
        expect(q('#mi-virtual')).not_to_be_checked()
        prepare(rescore)
        audition()
        expect(q('#mi-beam-remove')).to_be_enabled()
        current = read(prefix + ('rescored' if rescore else 'restored'))
        assert current[:4] == expected_frame[:4]
        if with_width:
            same_optics(current, sized)
            assert float(width.input_value()) == diameter
            # A fresh score can change the reference look independently.
            # The protected receiving fixture still has to hit its held size.
            assert abs(projected_diameter(current, POSITION['height']) - diameter) < .001
            if not rescore:
                expect(delta).to_have_text('Ø within 1 mm')
            capture(prefix + ('rescored' if rescore else 'restored'))
            if rescore:
                middle, following = later_frames('width-rescored-')
                same_optics(middle, sized)
                assert zoom_word(following) != zoom_word(sized)
        if not rescore:
            assert current == expected_frame
            expect(distance).to_contain_text('0.00 m apart')
        apply.click()
        expect(q('#dialog')).to_be_hidden()
        expect(q('button.output')).to_have_text('Preview')
        after = save(prefix + ('rescored.show.json' if rescore else 'muted.show.json'))
        assert not after['fixtures'][0]['enabled'] and not after['fixtures'][-1]['enabled']
        q('#undo').click()
        assert save() == before
        q('#redo').click()
        assert save() == after
        return after

    for with_width in (True, False):
        accepted = resume(with_width)
        check_commit(before, accepted, target, universe, point, sized if with_width else corrected,
                     zoom if with_width else None)
        print(f'PASS CAD v{6 if with_width else 5}, protected hold, cue 2 restore, muted apply and exact undo/redo.')
        if not small:
            q('#undo').click()
            assert save() == before
            verify_rescore(accepted, resume(with_width, True))
            print('PASS 32-cue rescore preserved the receiver hold and operator edits.')
        if with_width:
            q('#undo').click()
            assert save() == before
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
