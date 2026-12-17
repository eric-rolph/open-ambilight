"""Check authored scenery on two Nightfall transfers in offline Chrome.

Pass a loopback Studio preview URL. Optional --kits points at the delivered
Rehearsal/Width directory to also check its saved v6 projects against the build.
Without this option, both baseline and obstructed fixtures are generated.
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

from smoke_cad_aim import check_commit, hit, projected_diameter, required_zoom
from smoke_cad_pairing import revise
from smoke_cad_spare import POSITION, START, rehearsal, small_return
from smoke_mode_impact import swap_to_wash


def platform(name, point):
    """A physical-size 24 cm wide box centered on the calculated axis at floor level."""
    x, depth = point
    return dict(id=name.lower().replace(' ', '-'), name=name, kind='box', color='#d37a57',
                x=round(x, 4), y=.18, z=round(depth, 4), width=.24, height=.36, depth=.24,
                pitch=0, roll=0, yaw=0)


def intersects(mount, point, box):
    """Independent line segment versus axis-aligned slab intersection in deck metres."""
    near, far = 0., 1.
    destination = (point[0], 0, point[1])
    for a, b, key, size in zip(mount, destination, 'xyz', ('width', 'height', 'depth'), strict=True):
        lo = box[key] - box[size] / 2
        hi = box[key] + box[size] / 2
        if abs(a - b) < 1e-12:
            if not lo <= a <= hi:
                return False
            continue
        t0, t1 = sorted(((lo - a) / (b - a), (hi - a) / (b - a)))
        near, far = max(near, t0), min(far, t1)
        if near > far:
            return False
    return True


def run(page, base, kit, evidence, small):
    q = page.locator
    errors = []

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append('Unexpected ' + req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(30000)
    expect.set_options(timeout=20000)
    page.goto(base + '?show=nightfall&mix=redrocks&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')
    expect(q('button.output')).to_have_text('Preview')
    universe = 2 if small else 102
    files = '[data-act=files]:visible'
    beam, hold = q('#mi-beam'), q('#mi-beam-hold')
    apply = q('#mi-apply')
    left, right = q('#mi-beam-from'), q('#mi-beam-to')
    distance, angles = q('#mi-beam-distance'), q('#mi-beam-angles')
    nearby = q('#mi-beam-nearby')

    def keep(name, data):
        if name and evidence:
            (evidence / name).write_bytes(data)
        return data

    def capture(name, target=beam):
        if evidence:
            page.mouse.move(8, 8)
            target.evaluate('e=>e.scrollIntoView({block:"center"})')
            page.screenshot(path=evidence / (name + '.png'))
            target.screenshot(path=evidence / (name + '-inspector.png'))

    def download(selector, name=None):
        with page.expect_download() as result:
            q(selector).click()
        return keep(name, result.value.path().read_bytes())

    def export(menu, action, name=None):
        q(menu).first.click()
        data = download('#dialog [data-act=' + action + ']', name)
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def save(name=None):
        return json.loads(export('button.project', 'save', name))

    def upload(selector, name, data):
        with page.expect_file_chooser() as picker:
            q(selector).click()
        mime = 'application/zip' if name.endswith('.mvr') else 'application/json'
        picker.value.set_files(dict(name=name, mimeType=mime, buffer=data))

    def load(show, name=None):
        q('button.project').click()
        upload('#dialog [data-act=open]', 'original.show.json', json.dumps(show).encode())
        expect(q('#dialog')).to_be_hidden()
        assert save(name) == show
        expect(q('button.output')).to_have_text('Preview')

    def new_drawings(prefix=''):
        original = export(files, 'exportMvr', prefix + 'original.mvr')
        returned = revise(original, small_return if small else swap_to_wash)
        return original, keep(prefix + 'return.mvr', returned)

    def rehearse(drawings, review=None):
        original, returned = drawings
        q(files).first.click()
        upload('#dialog [data-act=importMvr]', 'return.mvr', returned)
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files(dict(name='original.mvr', mimeType='application/zip', buffer=original))
        expect(q('#mi-ancestor')).to_contain_text('original.mvr')
        if review:
            upload('#mi-resume-review', 'review.cad.json', review)
            expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
        else:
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
            assert all(route.input_value() for route in routes.all())
            for check in q('#mi-adaptation input[data-ack]').all():
                check.check()
            q('#mi-stage-adaptation').press('Enter')
            expect(q('#mi-adaptation')).to_be_hidden()
        expect(apply).to_be_disabled()
        expect(q('#mi-virtual')).not_to_be_checked()
        q('#mi-prepare').press('Enter')
        expect(apply).to_be_enabled()
        q('#mi-beam-jump').click()
        expect(q('#mi-cue')).to_have_value('main/0')
        expect(q('#mi-virtual')).to_be_checked()
        expect(q('#mi-aim')).to_have_value('motor')
        q('#mi-start').click()
        expect(q('#mi-delta')).to_contain_text('50 released')
        expect(q('#mi-seconds')).to_have_text('+0.000 s')
        expect(beam).to_have_js_property('open', True)
        expect(q('#mi-beam-match')).to_be_enabled()

    def slots(label, source=False):
        if not q('#mi-channels').evaluate('e=>e.open'):
            q('#mi-channels > summary').click()
        q('#mi-channel-filter').select_option('all')
        expect(q('#mi-channel-status')).to_contain_text('First light · +0.000 s')
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on')
        u, count, side = (1, 80 if small else 455, 'Before') if source else (universe, 65, 'After')
        q('#mi-channel-search').fill(f'U{u}')
        expect(q('#mi-channel-count')).to_contain_text(f'of {count} ')
        data = download('#mi-channel-export', f'{label}-U{u}.csv')
        rows = list(csv.DictReader(StringIO(data.decode('utf-8-sig'))))
        assert len(rows) == count
        for i, row in enumerate(rows[:65]):
            assert int(row['Universe']) == u and int(row['Channel']) == (1 if source else START) + i
            assert row[side + ' enabled'] == 'Yes' and float(row['Elapsed seconds']) == 0
            assert row['Cue or step'] == '1'
        assert [r[side + ' function'] for r in rows[:4]] == ['Pan', 'Pan fine', 'Tilt', 'Tilt fine']
        return bytes(int(r[side + ' byte']) for r in rows[:65])

    def report(name=None):
        (request,) = json.loads(download('#mi-spare-report', name))['requests']
        assert request['receiver']['universe'] == universe and request['receiver']['start'] == START
        return request

    def draft():
        return {key: float(q('#mi-beam-' + key).input_value()) for key in ('x', 'depth', 'diameter')}

    def close():
        q('#dialog footer [data-act=close]').click()
        expect(q('#dialog')).to_be_hidden()

    # Measure the real rehearsal first. Use each head's exported pan and tilt
    # to position the risers rather than reading the inspector's estimates.
    before = json.loads((kit / 'original.show.json').read_bytes()) if kit else rehearsal(save(), small)
    load(before)
    if kit:
        first_pair = ((kit / 'original.mvr').read_bytes(), (kit / 'return.mvr').read_bytes())
        rehearse(first_pair, (kit / 'width-review.cad.json').read_bytes())
    else:
        first_pair = new_drawings('baseline-')
        rehearse(first_pair)
        q('#mi-beam-match').click()
        q('#mi-beam-match-size').click()
        hold.click()
    expect(distance).to_have_text('0.00 m apart')
    expect(q('#mi-beam-width-delta')).to_have_text('Ø within 1 mm')
    mark = draft()
    request = report('baseline-request.json')
    assert request['deckTargetsM'] == [dict(cue='1', **mark)]
    if kit:
        assert request == json.loads((kit / 'width-request.json').read_bytes())['requests'][0]
    capture('baseline')
    q('#mi-beam-remove').click()
    expect(distance).to_have_text('3.94 m apart' if small else '1.80 m apart')
    source, receiver = slots('baseline', True), slots('baseline')
    close()
    assert save() == before
    head, v = before['fixtures'][0], before['venue']
    rig = (head['x'] * v['width'], (1 - head['y']) * v['height'], head['depth'] * v['depth'])
    spare = (POSITION['x'], POSITION['height'], POSITION['depth'])
    a, b = hit(source, *rig), hit(receiver, *spare)
    assert math.dist(a, (mark['x'], mark['depth'])) < .002
    riser, dolly = platform('Downstage riser', a), platform('Camera dolly', b)
    assert intersects(rig, a, riser) and intersects(spare, b, dolly)
    assert not intersects(rig, a, dolly) and not intersects(spare, b, riser)
    changed = deepcopy(before)
    changed.setdefault('set', []).extend([riser, dolly])
    load(changed, 'original.show.json')
    second_pair = new_drawings()
    rehearse(second_pair)
    expect(left).to_contain_text(riser['name'])
    expect(right).to_contain_text(dolly['name'])
    assert slots('source', True) == source and slots('start') == receiver
    original_report = report('before-request.json')
    assert 'deckTargetsM' not in original_report
    q('#mi-beam-fit').click()
    capture('initial')
    q('#mi-beam-match').click()
    expect(hold).to_be_disabled()
    expect(angles).to_contain_text(riser['name'])
    capture('aim-blocked')
    q('#mi-beam-match-size').click()
    proposal = draft()
    assert proposal == mark, (proposal, mark)
    expect(hold).to_be_disabled()
    expect(nearby).to_be_enabled()
    capture('blocked')
    nearby.click()
    expect(hold).to_be_enabled()
    alternative = draft()
    suggested = (alternative['x'], alternative['depth'])
    assert .095 < math.dist(a, suggested) < 2.005
    assert not any(intersects(spare, suggested, box) for box in (riser, dolly))
    assert alternative['diameter'] == proposal['diameter']
    capture('alternative')
    # A pasted proposal must go through the same geometry checks and leave
    # the previously accepted local numbers and crew instructions intact.
    q('#mi-beam-director summary').click()
    q('#mi-beam-brief').fill('Match the source position and width.')
    q('#mi-beam-import').click()
    q('#mi-beam-reply').fill(json.dumps(mark))
    q('#mi-beam-read').click()
    expect(q('#mi-beam-feedback')).to_contain_text(riser['name'])
    assert draft() == alternative and report() == original_report
    capture('reply-blocked')
    q('#mi-beam-director summary').click()
    # Start the sweep away from the strike. The reported jump has to
    # restore the first pair of frames instead of leaving the playhead put.
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    frames = math.ceil(40 * (before['cues'][1]['time'] - before['cues'][0]['time']))
    status, result = q('#mi-beam-scan-status'), q('#mi-beam-scan-result')
    target = original_report['receiver']['id']

    def sweep(name, blocked):
        q('#mi-beam-scan').click()
        expect(status).to_contain_text(f'{frames} frames', timeout=45000)
        expect(result).to_contain_text(riser['name'])
        expect(q('#mi-beam-scan-jump')).to_contain_text('+0.000 s')
        scan = json.loads(download('#mi-beam-scan-save', name + '.json'))
        assert scan['format'] == 'open-ambilight/beam-scan-1' and scan['cueIndex'] == 0
        assert scan['source'] == head['id'] and scan['to'] == target
        assert scan['frames'] == frames and scan['rate'] == 40
        bins = scan['bins']
        assert len(bins) == min(frames, 256) and sum(b['frames'] for b in bins) == frames
        assert sum(b['clearPairs'] for b in bins) == scan['clearPairs']
        for side, box in [('before', riser), ('after', dolly)]:
            totals = scan[side]
            assert totals['strikes'] + totals['clear'] == totals['onDeck'] <= totals['lit'] <= frames
            assert totals['strikes'] == sum(o['strikes'] for o in totals['objects'])
            if side == 'before' or blocked:
                assert totals['firstStrike']['tick'] == 0 and bins[0][side + 'Strike']
                assert any(o['name'] == box['name'] and o['strikes'] for o in totals['objects'])
            else:
                assert not totals['strikes'] and not any(b['afterStrike'] for b in bins)
        capture(name)
        return scan

    scan = sweep('sweep', True)
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    graph = result.locator('canvas')
    graph.press('End')
    expect(q('#mi-seconds')).to_have_text(f"+{scan['bins'][-1]['tick']/40:.3f} s")
    q('#mi-beam-scan-jump').click()
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    expect(left).to_contain_text(riser['name'])
    expect(right).to_contain_text(dolly['name'])
    assert slots('strike') == receiver

    # Move upstage manually. Verify the new ray independently and export
    # the exact v6 proposal before committing the modified, muted patch.
    corrected = dict(mark, depth=round(mark['depth'] + .5, 5))
    point = (corrected['x'], corrected['depth'])
    assert not any(intersects(spare, point, box) for box in (riser, dolly))
    for key, value in corrected.items():
        q('#mi-beam-' + key).fill(str(value))
    expect(hold).to_be_enabled()
    capture('draft')
    assert report() == original_report
    hold.click()
    expect(distance).to_have_text('0.50 m apart')
    expect(q('#mi-beam-remove')).to_be_enabled()
    expect(hold).to_be_disabled()
    expect(left).to_contain_text(riser['name'])
    # A clear center can still have a shadow on part of the footprint.
    expect(right).not_to_contain_text('Blocked by')
    expect(result).to_be_hidden()
    capture('corrected')
    final = slots('corrected')
    actual = hit(final, *spare)
    assert math.dist(point, actual) < .002
    assert not any(intersects(spare, actual, box) for box in (riser, dolly))
    assert abs(projected_diameter(final, spare[1]) - corrected['diameter']) < .001
    assert final[4:10] == receiver[4:10] and final[12:] == receiver[12:]
    assert slots('corrected', True) == source
    updated = report('request.json')
    assert updated == dict(original_report, deckTargetsM=[dict(cue='1', **corrected)])
    clean = sweep('sweep-after', False)
    assert clean['before'] == scan['before']
    review_bytes = download('#mi-save-review', 'review.cad.json')
    review = json.loads(review_bytes)
    assert review['format'] == 'open-ambilight/cad-review-6'
    ((unit, plan),) = review['production']['adaptations']
    assert unit == head['id'] and plan['holds'] == [dict(index=0, to=target, **corrected)]
    q('#mi-spare-sheet').click()
    table = page.frame_locator('#mi-crew iframe').locator('article table').last
    expect(table.locator('tbody tr td')).to_have_text(['1', *(f'{n:.3f} m' for n in corrected.values())])
    download('#mi-sheet-save', 'equipment.html')
    q('#mi-sheet-close').click()
    close()
    assert save() == changed
    rehearse(second_pair, review_bytes)
    expect(distance).to_have_text('0.50 m apart')
    assert report() == updated and slots('restored') == final
    apply.click()
    expect(q('#dialog')).to_be_hidden()
    expect(q('button.output')).to_have_text('Preview')
    after = save('muted.show.json')
    zoom = required_zoom(receiver, point, corrected['diameter'])
    check_commit(changed, after, target, universe, point, final, zoom)
    q('#undo').click()
    assert save() == changed
    q('#redo').click()
    assert save() == after
    assert not errors, errors
    summary = dict(fixtures=len(before['fixtures']), frames=frames, first=mark, nearby=alternative,
                   final=corrected, actual=actual, obstructions=[riser, dolly],
                   receiver_strikes=[s['after']['strikes'] for s in (scan, clean)])
    keep('results.json', json.dumps(summary, indent=2).encode())
    print(f'PASS {len(before["fixtures"])} fixtures, {frames} frames, intercepted original and spare, '
          'nearby and manual corrections, pasted conflict rejected, crew handoff, v6, muted apply and undo/redo.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--kits', type=Path)
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    parsed = urlsplit(args.url)
    if (not __debug__ or parsed.scheme not in ('http', 'https') or parsed.username is not None
            or parsed.hostname not in ('localhost', '127.0.0.1', '::1') or parsed.query or parsed.fragment):
        parser.error('Use a loopback preview base URL with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            for small in (True, False):
                room = 'Local' if small else 'Tour'
                evidence = args.evidence / room.lower() if args.evidence else None
                if evidence:
                    evidence.mkdir(parents=True, exist_ok=True)
                context = browser.new_context(viewport=dict(width=1920, height=1080), locale='en-US',
                                              device_scale_factor=2 if evidence else 1,
                                              service_workers='block', reduced_motion='reduce')
                page = context.new_page()
                try:
                    run(page, args.url.rstrip('/') + '/', args.kits / room if args.kits else None, evidence, small)
                except Exception:
                    if evidence and not page.is_closed():
                        page.screenshot(path=evidence / 'failure.png')
                    raise
                finally:
                    context.close()
        finally:
            browser.close()
