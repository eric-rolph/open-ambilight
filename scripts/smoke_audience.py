"""Run offline audience review in isolated Chrome without device or provider access."""
import argparse
import json

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
base = parser.parse_args().base.rstrip('/') + '/'


def inspect(p):
    errors, writes = [], []

    def route(request):
        r = request.request
        if r.method not in ('GET', 'HEAD'):
            writes.append(r.url)
        if r.url.startswith(base) and r.method in ('GET', 'HEAD'):
            request.continue_()
        else:
            request.abort()

    p.route('**/*', route)
    p.on('pageerror', lambda e: errors.append(e.stack))
    p.set_default_timeout(15000)
    q = p.locator

    def btn(name):
        return q('[data-ar="' + name + '"]').first

    def field(name):
        return q('[data-record="' + name + '"]')

    def export():
        with p.expect_download() as info:
            btn('export').click()
        return json.loads(info.value.path().read_text(encoding='utf-8'))

    def reopen():
        q('button.project').click()
        q('[data-phase=prep]').click()
        q('[data-act=audience]').click()
        expect(q('.aud-review')).to_be_visible()

    # Use the fixed touring study for the original 8 procedural clips. The Red
    # Rocks mix now programs per-cue formations, checked separately below.
    p.goto(base+'?show=equipment&panel=audience', wait_until='domcontentloaded', timeout=45000)
    expect(q('.ar-clips button')).to_have_count(8)
    expect(q('.ar-profile [data-row]')).to_have_count(70)
    btn('example').click()
    expect(q('.ar-report')).to_contain_text('26–29')
    expect(q('.ar-report')).to_contain_text('None flagged')
    q('.ar-profile [data-row="27"]').click()
    expect(q('.ar-slider')).to_have_value('27')
    q('.ar-slider').press('ArrowRight')
    expect(q('.ar-report')).to_contain_text('Row 28')
    packet = export()
    assert len(packet['cues']) == 8 and packet['preview']['peak'] == 5
    assert packet['missingOccupancy'] == ['performer'] and not packet['draft']
    assert all(any(s['possibleAudienceRows'] and s['possibleMixRows'] for s in c['sources'])
               for c in packet['cues'])
    assert len(packet['evidence']) == 9 and len(packet['revision']) == 64
    btn('clip1').click()
    q('.ar-source').select_option('1')
    expect(q('.ar-title')).to_have_text('First fan')
    btn('tab1').click()
    btn('add').click()
    field('a.0.name').fill('Apron <test>')
    field('a.0.kind').select_option('performer')
    field('a.0.distance').fill('-2')
    field('a.0.height').fill('0')
    btn('save').click()
    expect(q('.aud-review')).to_be_visible()
    field('a.0.height').fill('2')
    btn('tab2').click()
    field('event').fill('Rehearsal')
    field('e.scan.owner').fill('Review lead')
    field('e.scan.reference').fill('Ref 012')
    btn('link-scan').click()
    expect(q('[data-state=scan]')).to_have_text('Linked · unverified')
    draft = export()
    assert draft['revision'] != packet['revision'] and draft['draft']
    assert draft['occupiedAreas'][0]['name'] == 'Apron <test>' and not draft['missingOccupancy']
    for i in [2, 1, 0]:
        btn('tab'+str(i)).click()
        for w, h in [(320, 640), (390, 844), (768, 890), (1440, 920)]:
            p.set_viewport_size({'width': w, 'height': h})
            p.wait_for_timeout(100)
            for el in ['.aud-review', '.ar-tabs', '.ar-body', '.ar-view' if i == 0 else '.ar-page']:
                overflow = q(el).evaluate('e=>e.scrollWidth-e.clientWidth')
                assert overflow <= 2, (i, w, el, overflow)
    expect(q('.ar-areas')).to_contain_text('Apron <test>')
    p.keyboard.press('Escape')
    expect(q('.ar-error')).to_contain_text('Unsaved changes')
    btn('save').click()
    expect(q('.aud-review')).to_have_count(0)
    p.reload(wait_until='domcontentloaded')
    btn('tab2').click()
    with p.expect_download() as text_file:
        btn('brief').click()
    brief = text_file.value.path().read_text(encoding='utf-8')
    assert 'Ref 012' in brief and '8 of 8 scored' in brief and 'Mix rows 8–15' in brief
    expect(q('[data-state=scan]')).to_have_text('Linked · unverified')
    field('date').fill('2027-01-22')
    expect(q('[data-state=scan]')).to_have_text('Earlier revision')
    btn('cancel').click()
    reopen()
    saved = export()
    assert saved['revision'] == draft['revision'] and not saved['draft']
    btn('view').click()
    expect(q('#hv-row')).to_have_value('28')
    reopen()
    btn('clip1').click()
    btn('edit').click()
    q('#fx-audience').click()
    expect(q('.ar-title')).to_have_text('First fan')
    btn('tab2').click()
    expect(field('event')).to_be_disabled()
    p.keyboard.press('Escape')
    expect(q('#fx-audience')).to_be_visible()
    p.goto(base+'?show=projection&at=24', wait_until='domcontentloaded', timeout=45000)
    q('[data-pj=audience]').click()
    expect(q('.ar-plot-head')).to_contain_text('Vector path envelope')
    assert export()['draft']
    btn('cancel').click()
    expect(q('[data-pj=audience]')).to_be_visible()
    p.goto(base+'?show=nightfall&mix=showcase&panel=audience', wait_until='domcontentloaded', timeout=45000)
    packet = export()
    rows = packet['cues']
    assert len(set(s['clip']['id'] for s in rows)) == 8
    off = next(i for i, s in enumerate(rows) if s['status'] == 'Cue off')
    assert not rows[off]['sources']
    btn('clip'+str(off)).click()
    expect(q('.ar-view')).to_contain_text('No simulated beams')
    arc = next(i for i, s in enumerate(rows) if s.get('projectionOverride', {}).get('formation') == 'arc')
    btn('clip'+str(arc)).click()
    expect(q('.ar-source option')).to_have_count(11)
    q('.ar-source').select_option('9')
    assert len(rows[arc]['sources']) == 10 and rows[arc]['sources'][9]['name'] == 'P10'
    expect(q('.ar-source')).to_have_value('9')
    print('Showcase', len(rows), 'intervals, peak', packet['preview']['peak'], 'virtual sources, dark hold and 10-source arc passed.')
    assert not errors and not writes, (errors, writes)
    print('Audience review passed. 8 cues, 70 rows, mix area, occupancy, evidence, revision, '
          'JSON, seat camera, two draft editors, four viewports, no network writes.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    inspect(browser.new_page(viewport={'width': 1440, 'height': 920},
                             reduced_motion='reduce', service_workers='block'))
    browser.close()
