"""Chrome rehearsal of REAPER marker exchange with a generated 400-fixture show."""
from io import BytesIO
import json
import re
import sys
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def run(page, url):
    q = page.locator
    page.set_default_timeout(20000)

    def download(button):
        with page.expect_download() as pending:
            q('#fe-' + button).click()
        item = pending.value
        payload = item.path().read_bytes()
        if button in ('rpp-save', 'copy'):
            assert item.suggested_filename.lower().endswith('.rpp')
        return payload

    def project():
        with ZipFile(BytesIO(download('zip'))) as archive:
            return json.loads(archive.read('show.json'))

    def exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def review(data):
        q('#fe-file').set_input_files(dict(name='Rehearsal.RPP', mimeType='application/octet-stream',
                                          buffer=data))

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes · 21 set pieces · 32 cues',
                                             timeout=30000)
    original = project()
    q('[data-fe-tab="3"]').click()
    raw = download('rpp-save')
    assert raw.startswith(b'<REAPER_PROJECT 0.1 ') and b'<TRACK' not in raw
    marks = re.findall(rb'(?m)^  MARKER (\d+) (\S+) "\[OA (\d+)\] ', raw)
    assert len(marks) == len(original['cues']) == 32
    for i, (number, time, label) in enumerate(marks):
        assert int(number) == int(label) == i + 1
        assert float(time) == original['cues'][i]['time']

    # Simulate DAW edits with existing project data. Region and track records
    # must remain byte-identical, even if they look like matching cue markers.
    extra = (b'  MARKER 1 0 "First light" 1 0 1 R\r\n'
             b'  MARKER 1 4 "" 1 0 1 R\r\n'
             b'  MARKER 53 16.77 "Music stand" 0 0 1 B\r\n'
             b'  <TRACK\r\n    NAME "Rehearsal"\r\n    MARKER 1 3 "First light" 0\r\n  >\r\n')
    assert raw.endswith(b'>\r\n')
    template = b'\xef\xbb\xbf' + raw[:-3] + extra + b'>\r\n'

    def shift(m):
        return m[1] + (str(float(m[2]) * .99).encode() if float(m[2]) else m[2])

    moved, count = re.subn(rb'(?m)^(  MARKER \d+ )(\S+)(?= "\[OA )', shift, template)
    assert count == 32
    with page.expect_file_chooser() as opened:
        q('#fe-rpp').click()
    opened.value.set_files(dict(name='Revised.rpp', mimeType='application/octet-stream', buffer=moved))
    expect(q('#fe-diff')).to_contain_text('32 matched · 31 changed')
    expect(q('.fe-status').first).to_contain_text('33 point markers')
    expect(q('#fe-page tr.fe-change')).to_have_count(31)
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        assert q('#fe').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
    assert download('copy') == template
    q('#fe-apply').click()
    expect(q('#dialog')).not_to_be_visible()

    exchange()
    edited = project()
    # Every committed timing edit also claims operator ownership. Undo must
    # restore both the times and their original provenance.
    for cue, previous in zip(edited['cues'], original['cues']):
        assert cue['time'] == previous['time'] * .99
        if cue['time'] != previous['time']:
            assert previous['program'] == {'origin': 'template'}
            assert cue['program'].pop('fields') == {'time': 'operator'}
        cue['time'] = previous['time']
    assert edited == original
    review(template)
    expect(q('#fe-diff')).to_contain_text('32 matched · 31 changed')
    assert download('copy') == moved
    review(moved)
    expect(q('#fe-diff')).to_contain_text('32 matched · 0 changed')
    expect(q('#fe-apply')).to_be_disabled()
    assert download('copy') == moved

    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert project() == original
    q('[data-fe-tab="3"]').click()
    assert download('rpp-save') == raw

    # An unmarked session can receive all cues without replacing the show.
    blank = re.sub(rb'(?m)^  MARKER .+?\r\n', b'', raw)
    review(blank)
    expect(q('#fe-diff .fe-error')).to_contain_text('No matching point markers')
    expect(q('#fe-apply')).not_to_be_visible()
    assert download('copy') == raw

    # Protected markers and duplicate matches cannot be silently overwritten.
    review(moved.replace(b'  TEMPO ', b'  LOCK 16392\r\n  TEMPO '))
    expect(q('#fe-diff')).to_contain_text('marker locking')
    q('#fe-copy').click()
    expect(q('#fe-note')).to_contain_text('Unlock project markers')
    review(raw.replace(b'[OA 2]', b'[OA 1]'))
    expect(q('#fe-diff .fe-error')).to_contain_text('duplicate cue matches')
    expect(q('#fe-apply')).not_to_be_visible()
    assert project() == original

    stems = (b'  <TEMPOENVEX\r\n    PT 0 120 1 262148\r\n    PT 4 120 1 262147\r\n  >\r\n'
             b'  <TRACK\r\n    <ITEM\r\n      <SOURCE WAVE\r\n'
             b'        FILE "Chords.wav"\r\n      >\r\n    >\r\n  >\r\n')
    arrangement = raw[:-3] + stems + b'>\r\n'
    review(arrangement)
    expect(q('#fe-diff')).to_contain_text('2 tempo or meter points')
    q('.fe-review summary').filter(has_text='Relink WAV files').click()
    q('#fe-wave-path').fill('../outside.wav')
    q('#fe-copy').click()
    expect(q('#fe-note')).to_contain_text('relative to the project')
    q('#fe-wave-path').fill('Media/New harmony.wav')
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width,height=920))
        assert q('#fe').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), width
    assert download('copy') == arrangement.replace(b'"Chords.wav"', b'"Media/New harmony.wav"')
    q('#fe-wave-reset').click()
    assert download('copy') == arrangement
    assert project() == original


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
        run(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5284/')
        assert not errors, errors
        br.close()
        print('Pass · REAPER, 400 fixtures, 32 markers, 31 moves, WAV relink and reset, locks, Undo, four viewports')
