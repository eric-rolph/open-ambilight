"""Chrome rehearsal of Table DAT cue timing and names on the 400-fixture Nightfall show."""
import argparse
from copy import deepcopy
from decimal import Decimal
from io import BytesIO
import json
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


HEADER = ['cue_id', 'cue', 'cue_name', 'start_s', 'fade_s',
          'video_call', 'video_deck', 'video_column', 'video_label']
TITLE = 'Écho & light / 雪'


def table(data):
    rows = [row.split('\t') for row in data.decode('utf-8-sig').splitlines()]
    assert len(rows) == 33 and all(len(row) == len(rows[0]) for row in rows)
    return rows


def raw(rows):
    return ('\ufeff' + '\r\n'.join('\t'.join(row) for row in rows) + '\r\n').encode()


def run(page, url):
    q = page.locator
    page.set_default_timeout(15000)

    def download(button):
        with page.expect_download() as pending:
            q('#fe-' + button).click()
        item = pending.value
        assert item.suggested_filename.lower().endswith('.zip' if button == 'zip' else '.tsv')
        return item.path().read_bytes()

    def project():
        with ZipFile(BytesIO(download('zip'))) as archive:
            return json.loads(archive.read('show.json'))

    def exchange():
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(data):
        q('#fe-file').set_input_files(dict(name='Tour.tsv', mimeType='text/tab-separated-values',
                                          buffer=data))

    def count(n):
        expect(q('#cf-count')).to_have_text(f'32 matched · {n} changed')

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes', timeout=30000)
    original = project()
    assert len(original['fixtures']) == 400 and len(original['cues']) == 32
    q('[data-fe-tab="3"]').click()
    exported = download('td-save')
    rows = table(exported)
    assert rows[0] == HEADER
    for n, (row, cue) in enumerate(zip(rows[1:], original['cues']), 1):
        assert row[:3] == [cue['id'], str(n), cue['name']]
        assert abs(float(row[3]) - cue['time']) < 1e-9
        assert abs(float(row[4]) - cue['fade']) < 1e-9

    # Simulate edits from the media operator. Preserve literal UTF-8, trailing
    # spaces, a private column, a BOM and CRLFs through both save directions.
    rows[0].append('media_note')
    for n, row in enumerate(rows[1:], 1):
        row.append(f'  A/{n:03d} · café / 雪  ')
    revised = deepcopy(rows)
    for row in revised[2:]:
        row[3] = format(Decimal(row[3]) + Decimal('0.060'), 'f')
    revised[1][2] = TITLE
    duplicate = deepcopy(revised)
    duplicate[2][0] = duplicate[1][0]
    with page.expect_file_chooser() as opened:
        q('#fe-td').click()
    assert opened.value.element.get_attribute('id') == 'fe-file'
    opened.value.set_files(dict(name='Repeated.tsv', mimeType='text/tab-separated-values',
                                buffer=raw(duplicate)))
    expect(q('.fe-error').first).to_contain_text('cue_id')
    expect(q('#cf-count')).to_have_count(0)
    assert project() == original

    review(raw(revised))
    count(32)
    expect(q('[data-use-name="1"]')).to_be_checked()
    expect(q('#fe-assistant')).to_be_hidden()
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        assert q('#fe').evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width
    current = download('copy')
    assert current == raw(rows)
    proposed = download('proposed')
    assert proposed == raw(revised)
    q('#cf-names').uncheck()
    count(31)
    expect(q('#fe-assistant')).to_be_visible()
    times_only = deepcopy(revised)
    times_only[1][2] = rows[1][2]
    assert download('proposed') == raw(times_only)
    q('#cf-all').uncheck()
    count(0)
    expect(q('#fe-apply')).to_be_disabled()
    expect(q('#fe-proposed')).to_be_hidden()
    q('[data-use-name="1"]').check()
    count(1)
    only_name = deepcopy(rows)
    only_name[1][2] = TITLE
    assert download('proposed') == raw(only_name)

    review(current)
    count(0)
    expect(q('#fe-apply')).to_be_disabled()
    review(proposed)
    count(32)
    q('#fe-apply').click()
    expect(q('#dialog')).to_be_hidden()
    exchange()
    expected = deepcopy(original)
    expected['cues'][0]['name'] = TITLE
    # Applying a reviewed external edit makes only the accepted field operator-owned.
    expected['cues'][0]['program']['fields'] = {'name': 'operator'}
    for cue, row in zip(expected['cues'][1:], revised[2:]):
        cue['time'] = float(row[3])
        cue['program']['fields'] = {'time': 'operator'}
    assert project() == expected
    review(proposed)
    count(0)
    assert download('copy') == proposed

    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert project() == original
    q('[data-fe-tab="3"]').click()
    assert download('td-save') == exported


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require Python assertions.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('address', nargs='?', default='http://127.0.0.1:5191/')
    parser.add_argument('--url')
    args = parser.parse_args()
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
        run(page, args.url or args.address)
        assert not errors, errors
        br.close()
        print('Pass · Table DAT, 400 fixtures, 31 timing edits, independent label, UTF-8, IDs, Undo')
