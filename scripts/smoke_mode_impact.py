"""Rehearse protected programming through a Nightfall MVR return and manual mode change.

Run against a loopback Studio preview. Pass --evidence DIR for the operator's
screenshots, mode reports and address comparisons. No live output is connected.
"""
import argparse
from copy import deepcopy
import csv
from io import BytesIO, StringIO
import json
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import revise
from smoke_production_revision import operator_edits


WASH = 'rogue-r2x-wash-15'
PROFILE = 'rivale-42'


def swap_to_wash(root):
    """Reuse the rig's own wash GDTF, preserving the head's ID, patch and pose."""
    root.remove(root.find('UserData'))
    fixtures = root.findall('.//Fixture')
    assert len(fixtures) == 400
    head = fixtures[0]
    assert '65 ch' in head.findtext('GDTFMode')
    wash = next(f for f in fixtures if 'Rogue-R2X-Wash' in f.findtext('GDTFSpec')
                and f.findtext('GDTFMode') == '15CH')
    for tag in ('GDTFSpec', 'GDTFMode'):
        head.find(tag).text = wash.findtext(tag)


def verify_commit(before, after):
    """The replacement is muted. Only the personality and wheel tokens may change."""
    expected = deepcopy(before)
    head, new = expected['fixtures'][0], after['fixtures'][0]
    assert not new['enabled'] and new['personality']['catalog'] == PROFILE
    assert len(new['personality']['channels']) == 42
    head.update(enabled=False, personality=new['personality'])
    for cue in expected['cues']:
        wheel = cue.get('tracking', {}).get(head['id'], {}).get('fixedGobo')
        if wheel and wheel['value'] is not None:
            assert wheel['value'].startswith('rivale-65:')
            wheel['value'] = wheel['value'].replace('rivale-65:', PROFILE + ':', 1)
    assert expected == after, 'Unexpected change to the show or a protected instruction'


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

    def download(menu, action):
        q(menu).first.click()
        with page.expect_download() as result:
            q(f'#dialog [data-act={action}]').click()
        data = result.value.path().read_bytes()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def save():
        return json.loads(download('button.project', 'save').decode('utf-8-sig'))

    def report(selector, name):
        with page.expect_download() as result:
            q(selector).click()
        data = result.value.path().read_bytes()
        if evidence:
            (evidence / name).write_bytes(data)
        return data.decode('utf-8-sig')

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def drawing(incoming):
        q(files).first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=importMvr]').click()
        picker.value.set_files(dict(name='Return.mvr', mimeType='application/zip', buffer=incoming))
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files(dict(name='Original.mvr', mimeType='application/zip', buffer=delivered))
        expect(q('#mi-ancestor')).to_contain_text('Original.mvr')

    before = operator_edits(save())
    assert len(before['fixtures']) == 400 and len(before['cues']) == 32
    head = before['fixtures'][0]
    assert head['enabled'] and head['personality']['catalog'] == 'rivale-65'
    unit = head['id']
    before['cues'][0]['tracking'][unit]['blade1a'] = dict(kind='move', value=.37, owner='operator', protected=True)
    delivered = download(files, 'exportMvr')
    with ZipFile(BytesIO(delivered)) as archive:
        uuid = ET.fromstring(archive.read('GeneralSceneDescription.xml')).find('.//Fixture').get('uuid')
    assert uuid
    q('button.project').click()
    with page.expect_file_chooser() as chooser:
        q('#dialog [data-act=open]').click()
    chooser.value.set_files(dict(name='Rehearsal.show.json', mimeType='application/json',
                                 buffer=json.dumps(before).encode()))
    expect(q('button.project span')).to_have_text(before['name'])
    assert save() == before

    impact = q('#mi-mode-impact')
    filters = q('#mi-impact-filter')

    def inspect(candidate, name, *, incoming=False):
        blocked = candidate == WASH
        expect(impact).to_be_visible()
        expect(impact).to_have_attribute('data-mode', candidate)
        expect(filters).to_have_value('all')
        filters.select_option('protected')
        rows = impact.locator('[data-impact-status]:visible')
        expect(rows.first).to_be_visible()
        assert all(rows.evaluate_all("rows => rows.map(r => r.dataset.protected === 'true')"))
        wheel = rows.filter(has_text='Fixed gobo').filter(has_text='Smoke rings').first
        expect(wheel).to_have_attribute('data-impact-status', 'blocked' if blocked else 'preserved')
        expect(wheel).to_contain_text('Cue 1')
        wheel.scroll_into_view_if_needed()
        capture(name)
        filters.select_option('blocked' if blocked else 'precision')
        expect(rows.filter(has_text='Fixed gobo' if blocked else 'Blade 1A').first).to_be_visible()
        # Search and paginate the visible rows. The saved report must still
        # contain the entire trace and the correct originating equipment.
        q('#mi-impact-next').press('Enter')
        expect(q('#mi-impact-back')).to_be_enabled()
        search = q('#mi-impact-search')
        search.fill('smoke rings' if blocked else 'Blade 1A')
        expect(rows.first).to_contain_text('Cue 1')
        expect(q('#mi-impact-back')).to_be_disabled()
        payload = json.loads(report('#mi-mode-report', name + '.json'))
        search.fill('')
        assert payload['format'] == 'open-ambilight/mode-impact-1'
        assert payload['fixture'] == dict(id=unit, name=head['name'])
        assert payload['source']['key'] == 'rivale-65' and payload['candidate']['key'] == candidate
        assert payload['fit'] is (not blocked)
        if incoming:
            assert payload['incoming'] == dict(uuid=uuid, mode='15CH', universe=1, channel=1)
        else:
            assert 'incoming' not in payload
        result = payload['impact']
        assert result['protected'] == sum(row['protected'] for row in result['rows']) >= 2
        for status in ('blocked', 'precision', 'preserved', 'review'):
            count = result['blockers' if status == 'blocked' else status]
            assert count == sum(row['status'] == status for row in result['rows'])
            expect(filters.locator(f'option[value="{status}"]')).to_contain_text(f'({count})')
        assert bool(result['blockers']) == blocked
        first = {row['attribute']: row for row in result['rows']
                 if row['kind'] == 'Tracking' and row.get('first') == 1}
        gobo = first['fixedGobo']
        assert gobo['last'] == 3 and gobo['protected'] and gobo['owner'] == 'operator'
        assert gobo['status'] == ('blocked' if blocked else 'preserved')
        assert 'Smoke rings' in gobo['detail']
        if not blocked:
            assert 'U1.035 → U1.024 · Byte 24' in gobo['detail']
            assert first['blade1a']['status'] == 'precision' and first['blade1a']['protected']
            assert '16-bit → 8-bit' in first['blade1a']['detail']
        return result

    # Exact identity must not silently authorize a cross-product change.
    drawing(revise(delivered, swap_to_wash))
    pair = q('select[data-pair="0"]')
    expect(q('#mi-pair-status')).to_contain_text('399 verified by ID')
    expect(pair).to_have_value('')
    expect(pair.locator('option[value="0"]')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    inspect_pair = q('#mi-pair-rows [data-pair-inspect="0"]')
    inspect_pair.press('Enter')
    from_drawing = inspect(WASH, 'incoming-wash', incoming=True)
    expect(q('#mi-mode-alternative')).to_be_hidden()
    expect(q('#mi-impact-stage')).to_be_hidden()
    q('#mi-impact-close').press('Enter')
    expect(impact).to_be_hidden()
    expect(inspect_pair).to_be_focused()
    expect(pair).to_have_value('')
    pair.select_option('skip')
    expect(q('#mi-retain')).not_to_be_checked()
    q('#mi-retain').check()
    expect(q('#mi-pair-status')).to_contain_text('All rows reviewed')
    q('#dialog footer [data-act=close]').click()
    assert save() == before
    print('PASS incompatible GDTF on the same UUID requires explicit review. Skip and retain preserved Studio.')

    # Rehearse a manual swap on an unchanged drawing so no other edits obscure the result.
    drawing(delivered)
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 0 to update')
    if not q('#mi-production').evaluate('e => e.open'):
        q('#mi-production summary').first.click()
    q('#mi-unit').select_option(index=0)
    q('#mi-mode-review > details > summary').press('Enter')
    q('#mi-mode-search').fill(WASH)
    wash = q(f'#mi-mode-review [data-mode-key="{WASH}"]')
    expect(wash).to_have_attribute('data-fit', 'false')
    expect(wash.locator('[data-mode-choice]')).to_have_count(0)
    wash.locator('summary').press('Enter')
    wash.locator('[data-mode-inspect]').press('Enter')
    assert inspect(WASH, 'manual-wash') == from_drawing, 'MVR and manual inspection disagree'
    expect(q('#mi-impact-stage')).to_be_hidden()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        assert impact.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width
        for control in (filters, q('#mi-mode-report'), q('#mi-mode-alternative'), q('#mi-impact-close')):
            assert control.evaluate('e => { const r = e.getBoundingClientRect(); '
                                    'return r.left >= -1 && r.right <= innerWidth + 1 && r.width > 0; }'), width
        if width == 390:
            capture('narrow-review')
    q('#mi-mode-alternative').press('Enter')
    inspect(PROFILE, 'alternative-profile')
    expect(q('#mi-mode')).to_have_value(PROFILE)
    expect(q('#mi-mode-status')).to_have_attribute('data-state', 'caution')
    expect(q('#mi-mode-status')).to_contain_text('Lower precision')
    expect(q('#mi-picks li')).to_have_count(0)
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-impact-stage').press('Enter')
    expect(impact).to_be_hidden()
    expect(q('#mi-picks li')).to_have_count(1)
    expect(q('#mi-picks li')).to_have_attribute('data-mode-key', PROFILE)
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('1 replacement · 0 cues rescored', timeout=25000)
    expect(q('#mi-apply')).to_be_enabled()
    print('PASS same protected gobo conflict in both workflows. Keyboard review staged one lower-precision profile.')

    if not q('#mi-audition').evaluate('e => e.open'):
        q('#mi-impact').click()
    q('#mi-cue').select_option('main/0')
    expect(q('#mi-delta')).to_contain_text('23 released', timeout=25000)
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled(timeout=25000)
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    q('#mi-channels > summary').click()
    q('#mi-channel-filter').select_option('all')
    search = q('#mi-channel-search')
    search.fill('#1')

    def channels(virtual):
        label = 'virtual replacements on' if virtual else 'replacements muted'
        expect(q('#mi-channel-status')).to_contain_text(label, timeout=25000)
        expect(q('#mi-channel-count')).to_contain_text('of 65')
        expect(q('#mi-channel-export')).to_be_enabled(timeout=25000)
        text = report('#mi-channel-export', 'virtual.csv' if virtual else 'muted.csv')
        rows = list(csv.DictReader(StringIO(text)))
        assert [int(r['Channel']) for r in rows] == list(range(1, 66))
        assert all(r['Cue or step'] == '1' and float(r['Elapsed seconds']) == 0 for r in rows)
        assert all(r['Universe'] == '1' and r['Before ID'] == str(unit) for r in rows)
        assert all(r['After ID'] == str(unit) for r in rows[:42])
        assert all(r['After enabled'] == ('Yes' if virtual else 'No') for r in rows[:42])
        assert all(r['Status'].lower() == 'released' and r['After ID'] == r['After byte'] == '' for r in rows[42:])
        assert rows[34]['Before function'] == rows[23]['After function'] == 'Fixed gobo'
        assert rows[34]['Before byte'] == '24'
        assert rows[46]['Before function'] == rows[32]['After function'] == 'Blade 1A'
        assert rows[47]['Before function'] == 'Blade 1A fine'
        word = (int(rows[46]['Before byte']) << 8) + int(rows[47]['Before byte'])
        assert word == round(.37 * 65535), word
        if virtual:
            assert rows[23]['After byte'] == '24'
            assert int(rows[32]['After byte']) == round(.37 * 255)
        else:
            assert all(r['After byte'] == '0' for r in rows[:42])
        return [r['Before byte'] for r in rows]

    muted = channels(False)
    q('#mi-virtual').check()
    assert channels(True) == muted, 'Virtual mode changed the Studio frame'
    search.fill('U1.024')
    q('button.mi-channel-row').first.click()
    detail = q('#mi-channel-detail .mi-channel-sides > div').last
    for label in ('Fixed gobo', 'Cue 1', 'Smoke rings', 'Protected', 'Next instruction · Cue 4', 'Operator'):
        expect(detail).to_contain_text(label)
    detail.scroll_into_view_if_needed()
    capture('virtual-gobo')
    # A channel table's sticky header must not cover the commit button.
    assert q('#mi-apply').evaluate('''button => {
        const r = button.getBoundingClientRect();
        return [0.2, 0.5, 0.8].every(t =>
          button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * t)));
    }'''), 'Other controls overlap Apply production while inspecting a channel'
    print('PASS U1.035 to U1.024, fixed gobo byte 24. Verified muted/virtual exports and 23 released slots.')

    # The rehearsal toggle must never arm the head on commit.
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    after = save()
    verify_commit(before, after)
    q('#undo').click()
    assert save() == before
    q('#redo').click()
    assert save() == after
    assert not errors, errors
    print('PASS committed muted, verified complete show through undo and redo. No writes or page errors.')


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
            page = browser.new_page(viewport=dict(width=1440, height=920), locale='en-US',
                                    service_workers='block', reduced_motion='reduce')
            run(page, args.url.rstrip('/') + '/', args.evidence)
        finally:
            browser.close()
