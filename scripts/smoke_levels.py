"""Rehearse Eos intensity returns on Nightfall without connecting to a desk."""
import csv
from decimal import Decimal
from io import BytesIO, StringIO
import json
import sys
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright


def records(raw):
    rows = list(csv.reader(StringIO(raw.decode('utf-8-sig'))))
    return rows[rows.index(['START_LEVELS']) + 2:rows.index(['END_LEVELS'])]


def run(page, url):
    q = page.locator
    page.set_default_timeout(20000)

    def download(selector):
        with page.expect_download() as pending:
            q(selector).click()
        return pending.value.path().read_bytes()

    def show():
        with ZipFile(BytesIO(download('#fe-zip'))) as z:
            return json.loads(z.read('show.json'))

    def open_csv(raw):
        q('#fe-file').set_input_files(dict(name='Practice.csv', mimeType='text/csv', buffer=raw))
        expect(q('#lv-apply')).to_be_enabled()

    def exchange():
        expect(q('#dialog')).to_be_hidden()
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def undo():
        page.keyboard.press('Escape')
        q('button[data-act=undo]').click()
        exchange()
        assert show() == original

    def verify(project, owner):
        # Remove only the expected moves from a copy. Compare the rest of the
        # project, including fixture IDs, video, group levels and every other cue.
        for i, value in enumerate(values):
            for n in (11, 12):
                cue = project['cues'][n]
                key = original['fixtures'][i]['id']
                prev = original['cues'][n].get('tracking', {}).get(key, {})
                row = cue['tracking'][key]
                level = row.pop('level')
                assert level['owner'] == owner and not level.get('protected')
                if n == 11:
                    assert level['kind'] == 'move' and Decimal(str(level['value'])) == value
                else:
                    assert level['kind'] == 'restore' and level['value'] is None
                assert row == prev
                if not row:
                    del cue['tracking'][key]
        assert project == original

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&view=levels&at=61',
              wait_until='domcontentloaded')
    expect(q('#lv-summary')).to_contain_text('Cue 12 only · 240 direct · 160 RGB', timeout=30000)
    original = show()
    assert len(original['fixtures']) == 400 and len(original['cues']) == 32
    assert len(original['effects']) == 12 and len(original['set']) == 21
    assert sum(f['ledCount'] for f in original['fixtures']) == 9600
    raw = download('#lv-save')
    rows = records(raw)
    assert len(rows) == 1200 and all(int(r[5]) == i % 400 + 1 for i, r in enumerate(rows))
    for width in [320, 390, 768, 1440]:
        page.set_viewport_size(dict(width=width, height=960))
        assert q('#fe').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    assert q('#lv-before').evaluate('e => e.toDataURL() !== document.querySelector("#lv-after").toDataURL()')
    q('#lv-filter').select_option('truss')
    q('#lv-all').uncheck()
    expect(q('#lv-total')).not_to_contain_text('400 / 400')
    q('#lv-filter').select_option('')
    q('#lv-all').check()
    expect(q('#lv-total')).to_contain_text('400 / 400')
    q('#lv-next').click()
    expect(q('#lv-page')).to_have_text('41–80 of 400')
    q('#lv-prev').click()
    q('[data-level="0"]').fill('102')
    expect(q('#lv-status')).to_contain_text('channel 1')
    expect(q('#lv-apply')).to_be_disabled()
    expect(q('#lv-save')).to_be_disabled()
    q('[data-level="0"]').fill('65.1234')
    q('[data-level="2"]').fill('2.7451')
    q('[data-pick="1"]').uncheck()
    q('#lv-scale').fill('50')
    q('#lv-look').select_option('2')
    q('#lv-look').select_option('0')
    expect(q('[data-level="0"]')).to_have_value('65.1234')
    expect(q('[data-result="0"]')).to_have_text('32.5617%')
    expect(q('[data-result="2"]')).to_have_text('1.3726%')
    expect(q('[data-pick="1"]')).not_to_be_checked()
    revised = records(download('#lv-save'))
    assert len(revised) == len(rows)
    for i, (old, new) in enumerate(zip(rows, revised)):
        if i == 1 or i >= 400:
            assert old == new
        else:
            assert old[:8] + old[9:] == new[:8] + new[9:]
            expected = {0: Decimal('32.5617'), 2: Decimal('1.3726')}
            assert Decimal(new[8]) == expected.get(i, Decimal(old[8]) / 2)
    q('[data-pick="1"]').check()
    copy = download('#lv-save')
    values = [Decimal(r[8]) / 100 for r in records(copy)[:400]]
    q('#lv-apply').click()
    exchange()
    verify(show(), 'operator')
    open_csv(raw)
    q('#lv-cue').select_option('11')
    q('#lv-tracked').click()
    assert download('#lv-save') == copy
    undo()
    open_csv(copy)
    q('#lv-cue').select_option('11')
    q('#lv-send').click()
    commands = q('#sa-lines').input_value().splitlines()
    assert 1 < len(commands) <= 24 and all(x.startswith('cue 12 levels ') for x in commands)
    q('#sa-review').click()
    q('#sa-apply').click()
    if q('#dialog').is_visible():
        q('#sa-apply').click()
    exchange()
    verify(show(), 'assistant')
    undo()
    open_csv(raw)
    q('#lv-study').click()
    expect(q('.fe-heading')).to_contain_text('400 disabled dimmers · 3 snapshots')
    q('#fe-apply').click()
    exchange()
    study = show()
    assert len(study['fixtures']) == 400 and not any(f['enabled'] for f in study['fixtures'])
    for i, record in enumerate(rows):
        key = study['fixtures'][i % 400]['id']
        level = study['cues'][i // 400]['tracking'][key]['level']
        assert Decimal(str(level['value'])) == Decimal(record[8]) / 100
    undo()

    # Visiting a protected cue temporarily removes a row from the proposal.
    # It must not forget a manual edit or a different, deliberately skipped row.
    locked = json.loads(json.dumps(original))
    key = locked['fixtures'][0]['id']
    locked['cues'][12].setdefault('tracking', {}).setdefault(key, {})['level'] = dict(
        kind='move', value=0.2, owner='operator', protected=True)
    q('#fe-file').set_input_files(dict(name='Locked.json', mimeType='application/json',
                                      buffer=json.dumps(locked).encode()))
    exchange()
    open_csv(raw)
    q('#lv-cue').select_option('11')
    q('[data-level="0"]').fill('71.2345')
    q('[data-pick="1"]').uncheck()
    q('#lv-cue').select_option('12')
    expect(q('#lv-total')).to_have_text('398 / 400 selected · 1 skipped')
    expect(q('#lv-rows')).to_contain_text('Protected level')
    q('#lv-cue').select_option('11')
    expect(q('#lv-total')).to_have_text('399 / 400 selected')
    expect(q('[data-pick="0"]')).to_be_checked()
    expect(q('[data-level="0"]')).to_have_value('71.2345')
    expect(q('[data-pick="1"]')).not_to_be_checked()
    expect(q('#lv-apply')).to_be_enabled()


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = br.new_page(reduced_motion='reduce', service_workers='block')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        def read_only(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            if 'static.cloudflareinsights.com' in route.request.url:
                return route.abort()
            route.continue_()

        page.route('**/*', read_only)
        run(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/')
        assert not errors, errors
        br.close()
        print('Pass · 1,200 levels, 400 cue moves and restores, CSV returns, Assistant, study, undo, mobile')
