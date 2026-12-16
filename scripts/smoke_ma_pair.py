"""Offline Chrome rehearsal of paired sequence labels and timecode edits."""
import argparse
from copy import deepcopy
from io import BytesIO
import json
from xml.sax.saxutils import quoteattr
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


SEQ, TC = 'paired-sequence.xml', 'paired-timecode.xml'


def exercise(cues):
    """Original study objects with synthetic IDs, for Studio only."""
    def xml(body):
        return ('\ufeff<?xml version="1.0" encoding="UTF-8"?>\r\n'
                '<!-- Studio study only. Fictional references. -->\r\n'
                '<GMA3 DataVersion="2.5.1.1">\r\n' + body + '\r\n</GMA3>\r\n').encode()

    labels, events = [], []
    for i, cue in enumerate(cues, 1):
        name = quoteattr(cue['name'])
        labels.append(f'<Cue No=" {i}" Name={name}><Part Name={name} Note="Keep &amp; verify"/>'
                      '<Part Name="Independent"/></Cue>')
        events.append(f'<CmdEvent Name="Goto" Time="{cue["time"]:.3f}" CueDestination={name}>'
                      f'<RealtimeCmd Type="Key" Status="On" ExecToken="Goto" '
                      f'ValCueDestination="0.0.0.{i}000"/></CmdEvent>')
    return {
        SEQ: xml('<Sequence Name="Band"><Cue Name="OffCue"/><Cue No="0" Name="CueZero"/>\r\n' +
                 '\r\n'.join(labels) + '\r\n</Sequence>'),
        TC: xml('<Timecode Duration="183.000"><TrackGroup><Track Name="Music" '
                'Target="ShowData.DataPools.Default.Sequences.Band"><TimeRange Duration="To End">'
                '<CmdSubTrack>\r\n' + '\r\n'.join(events) +
                '\r\n</CmdSubTrack></TimeRange></Track></TrackGroup></Timecode>'),
    }


def run(page, url):
    q = page.locator
    page.set_default_timeout(15000)

    def download(button):
        with page.expect_download() as pending:
            q('#fe-' + button).click()
        item = pending.value
        assert item.suggested_filename.lower().endswith('.zip')
        return item.path().read_bytes()

    def project():
        with ZipFile(BytesIO(download('zip'))) as archive:
            return json.loads(archive.read('show.json'))

    def exchange():
        page.locator('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def open_pair(pair):
        q('[data-fe-tab="1"]').click()
        # Reverse the inputs and give them unrelated names to exercise content detection.
        with page.expect_file_chooser() as opened:
            q('#fe-ma-pair').click()
        assert opened.value.is_multiple()
        assert opened.value.element.get_attribute('id') == 'fe-pair-file'
        opened.value.set_files([
            dict(name='Band A.xml', mimeType='application/xml', buffer=pair[TC]),
            dict(name='Band B.xml', mimeType='application/xml', buffer=pair[SEQ]),
        ])

    def verify_zip(button, expected):
        payload = download(button)
        with ZipFile(BytesIO(payload)) as archive:
            assert sorted(archive.namelist()) == [SEQ, TC]
            assert archive.testzip() is None
            for name, raw in exercise(expected).items():
                assert archive.read(name) == raw, name
        return payload

    def reopen(payload):
        q('#fe-file').set_input_files(dict(name='Return.zip', mimeType='application/zip', buffer=payload))

    def count(n):
        expect(q('#cf-count')).to_have_text(f'32 matched · {n} changed')

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&at=42',
              wait_until='domcontentloaded')
    expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes', timeout=30000)
    original = project()
    assert len(original['fixtures']) == 400 and len(original['cues']) == 32
    revised = deepcopy(original['cues'])
    for cue in revised[1:]:
        cue['time'] += .060
    for n in (1, 2, 6, 17, 22, 31):
        revised[n-1]['name'] = f'Étude {n} & echo'
    pair = exercise(revised)
    mismatch = {**pair, TC: pair[TC].replace(b'Sequences.Band', b'Sequences.Other')}
    open_pair(mismatch)
    expect(q('#fe-note')).to_contain_text('track target')
    expect(q('#fe-apply')).to_have_count(0)
    open_pair(pair)
    count(32)
    expect(q('[data-use-name]')).to_have_count(6)
    expect(q('#cf-name-count')).to_have_text('6/6')
    expect(q('#fe-assistant')).to_be_hidden()
    expect(q('[data-use="1"]')).to_have_count(0)
    for width in (320, 390, 1280, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        assert q('#fe').evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width
    clean = verify_zip('copy', original['cues'])
    verify_zip('proposed', revised)

    q('#cf-names').uncheck()
    count(31)
    expect(q('#fe-assistant')).to_be_visible()
    q('#cf-all').uncheck()
    count(0)
    expect(q('#fe-apply')).to_be_disabled()
    expect(q('#fe-proposed')).to_be_hidden()
    q('[data-use-name="1"]').check()
    count(1)
    expect(q('#fe-assistant')).to_be_hidden()
    edited = deepcopy(original)
    edited['cues'][0]['name'] = revised[0]['name']
    verify_zip('proposed', edited['cues'])
    q('[data-use="2"]').check()
    q('[data-start="2"]').fill('20')
    expect(q('#cf-error')).to_contain_text('Cue 3')
    expect(q('#fe-apply')).to_be_disabled()
    q('[data-start="2"]').fill('7.875')
    q('#cf-shift').fill('125')
    edited['cues'][1]['time'] = 8
    count(2)
    expect(q('#cf-name-count')).to_have_text('1/6')
    selected = verify_zip('proposed', edited['cues'])
    q('#cf-reset').click()
    count(32)
    assert project() == original

    reopen(clean)
    count(0)
    expect(q('#fe-apply')).to_be_disabled()
    reopen(selected)
    count(2)
    expect(q('[data-use-name]')).to_have_count(1)
    q('#fe-apply').click()
    expect(q('#dialog')).to_be_hidden()
    exchange()
    # Accepting one label and one position marks only those fields as operator
    # edits. The original and every unselected field must still match exactly.
    assert original['cues'][0]['program'] == original['cues'][1]['program'] == {'origin': 'template'}
    edited['cues'][0]['program']['fields'] = {'name': 'operator'}
    edited['cues'][1]['program']['fields'] = {'time': 'operator'}
    assert project() == edited
    reopen(selected)
    count(0)
    page.keyboard.press('Escape')
    q('button[data-act=undo]').click()
    exchange()
    assert project() == original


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
        print('Pass · 400 fixtures, 32 paired cues, independent labels and times, ZIP, mobile fit, Undo')
