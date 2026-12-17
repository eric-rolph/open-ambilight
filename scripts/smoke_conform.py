"""Read-only Chrome rehearsal with synthetic files. No equipment or providers."""
from io import BytesIO
import json
import sys
from xml.sax.saxutils import quoteattr
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright


def run(page, url):
    q = page.locator
    page.set_default_timeout(15000)

    def download(button):
        with page.expect_download() as pending:
            q('#fe-' + button).click()
        return pending.value.path().read_bytes()

    def review(data, ext):
        q('#fe-file').set_input_files(dict(name='Rehearsal.' + ext,
                                         mimeType='application/octet-stream', buffer=data))

    def project():
        with ZipFile(BytesIO(download('zip'))) as archive:
            return json.loads(archive.read('show.json')), archive.read('music/cues.mid')

    def exchange():
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def undo():
        page.keyboard.press('Escape')
        q('button[data-act=undo]').click()
        exchange()
        assert project() == (original, midi)

    page.goto(url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&view=timing&at=42',
              wait_until='domcontentloaded')
    expect(q('#cf-count')).to_contain_text('32 matched · 31 changed', timeout=30000)
    original, midi = project()
    assert len(original['fixtures']) == 400 and len(original['effects']) == 12
    assert midi.startswith(b'MThd') and download('copy') == midi
    practice = download('sample')
    assert practice != midi and download('proposed') == practice
    q('[data-lane=fx]').check()
    expect(q('.cf-links summary')).to_contain_text('12 linked edits')
    for width in [320, 390, 1280, 1440]:
        page.set_viewport_size(dict(width=width, height=920))
        assert q('#fe').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    q('#cf-all').uncheck()
    expect(q('#fe-apply')).to_be_disabled()
    q('[data-use="2"]').check()
    q('[data-start="2"]').fill('29')
    expect(q('#cf-error')).to_contain_text('Cue 3')
    expect(q('#fe-apply')).to_be_disabled()
    expect(q('#fe-proposed')).to_be_hidden()
    q('[data-start="2"]').fill('7.875')
    q('#cf-shift').fill('125')
    expect(q('#cf-count')).to_contain_text('1 changed')
    q('#fe-apply').click()
    exchange()
    edited, _ = project()
    assert edited['cues'][1]['time'] == 8
    edited['cues'][1]['time'] = original['cues'][1]['time']
    assert edited['cues'][1]['program'].pop('fields') == {'time': 'operator'}
    edited['effects'] = original['effects']
    assert edited == original
    undo()

    # Verify that approving the multi-step edit through the Assistant produces
    # the same cue positions and FX envelope as approving it in the file review.
    review(practice, 'midi')
    q('[data-lane=fx]').check()
    q('#fe-apply').click()
    exchange()
    direct, marks = project()
    assert marks == practice
    assert len([1 for a, b in zip(original['effects'], direct['effects']) if a != b]) == 12
    review(marks, 'mid')
    expect(q('#cf-count')).to_contain_text('32 matched · 0 changed')
    undo()
    review(practice, 'mid')
    q('[data-lane=fx]').check()
    q('#fe-assistant').click()
    steps = q('#sa-lines').input_value().splitlines()
    assert len(steps) > 1 and all(s.startswith('conform ') and s.endswith(' with fx') for s in steps)
    q('#sa-review').click()
    q('#sa-apply').click()
    if q('#dialog').is_visible():
        q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    exchange()
    assisted, audio = project()
    assert audio == marks
    for a, b in zip(assisted['effects'], direct['effects']):
        for key in ('start', 'duration', 'fadeIn', 'fadeOut'):
            assert abs(a[key] - b[key]) < 1e-9
            a[key] = b[key]
    # Both approval routes must produce identical show values. The time
    # owner distinguishes an Assistant edit from a direct operator decision.
    for a, b in zip(assisted['cues'][1:], direct['cues'][1:]):
        assert a['program'].pop('fields') == {'time': 'assistant'}
        assert b['program'].pop('fields') == {'time': 'operator'}
    assert assisted == direct
    undo()

    # Construct original study objects, not imports for an operating console.
    cues = original['cues']
    sequence = ''.join(f'<Cue No="{i}" Name="Study {i}"/>' for i in range(1, 33))
    timed = ''.join(f'<CmdEvent Name="Goto" Time="{c["time"] + (.12 if i else 0):.3f}" '
                    f'CueDestination={quoteattr(c["name"])}>'
                    '<RealtimeCmd Type="Key" Status="On" ExecToken="Goto"/></CmdEvent>'
                    for i, c in enumerate(cues))
    for what, obj, changed in [
        ('Sequence', f'<Sequence Name="Study">{sequence}</Sequence>', 32),
        ('Timecode', '<Timecode Duration="183.000"><TrackGroup><Track Name="Music" '
         'Target="ShowData.DataPools.Default.Sequences.Study"><TimeRange Duration="To End">'
         f'<CmdSubTrack>{timed}</CmdSubTrack></TimeRange></Track></TrackGroup></Timecode>', 31)
    ]:
        raw = f'\ufeff<GMA3 DataVersion="2.5.1.1">{obj}</GMA3>'.encode()
        review(raw, 'xml')
        expect(q('#fe-diff')).to_contain_text(f'32 matched · {changed} changed')
        assert what in q('.fe-heading').inner_text()
        fixed = download('copy')
        assert fixed.startswith(b'\xef\xbb\xbf') and raw != fixed
        review(fixed, 'xml')
        expect(q('#fe-diff')).to_contain_text('32 matched · 0 changed')

    labels = ''.join(f'1,1,{n},,Act {n},Note {n}\r\n' for n in range(1, 33))
    patch = 'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n' + ''.join(
        f'{i},{f["profile"]},{f["dmxUniverse"] * 512 + f["dmxChannel"]}\n'
        for i, f in enumerate(original['fixtures'], 1)) + 'END_CHANNELS\n'
    body = ('START_TARGETS\r\nTARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,CUE_NOTES\r\n'
            + labels + 'END_TARGETS\r\n' + patch).encode()
    review(body, 'csv')
    expect(q('#fe-diff')).to_contain_text('32 matched · 32 changed')
    assert download('copy').endswith(patch.encode())
    q('#fe-domain-1').click()
    expect(q('#fe-diff')).to_contain_text('400 matched · 400 changed')
    fixed = download('copy')
    assert labels.encode() in fixed and fixed != body
    review(fixed, 'csv')
    q('#fe-domain-1').click()
    expect(q('#fe-diff')).to_contain_text('400 matched · 0 changed')
    q('#fe-domain-0').click()
    q('#fe-apply').click()
    exchange()
    edited, _ = project()
    for i, c in enumerate(edited['cues']):
        assert c['name'] == f'Act {i+1}' and c['notes'] == f'Note {i+1}'
        assert c['program'].pop('fields') == {'name': 'operator', 'notes': 'operator'}
        for prop in ('name', 'notes'):
            c[prop] = original['cues'][i][prop]
    assert edited == original
    undo()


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
        print('Pass · 400 fixtures, 32 cues, 12 FX, MIDI, Goto, sequence, Eos cues and patch, Assistant, Undo')
