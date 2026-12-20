"""Exercise the Studio inspector, mode review and virtual channel readback on loopback."""
import argparse
import csv
import io
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_tracking_depth import download


def fixture_study():
    # Use the installed charts, including any future slot changes. Expected
    # addresses and output bytes below are independent of this generator.
    return subprocess.check_output(['node', '-e', """
        const j = require('jiti').createJiti(process.cwd() + '/rehearsal.js');
        const { fixture, createShow, makeLayer } = j('./src/studio/presets.ts');
        const { applyPersonality } = j('./src/studio/personalities.ts');
        const { factory } = j('./src/studio/patchCommands.ts');
        const s = createShow('blank');
        s.name = 'Shutter rehearsal';
        s.fixtures = ['color-strike-m-30', 'ayrton-cobra-39'].map((key, i) =>
            applyPersonality(fixture('moving_head', 'truss', .3 + .4*i, .2, .4, {
                id: 'head' + i, name: i ? 'Spin' : 'Flash', dmxChannel: i ? 101 : 41,
            }), factory.find(p => p.catalog === key), true));
        const white = { effect:'solid', colors:Array(3).fill('#ffffff'), level:1, signal:'off' };
        s.cues[0].layers = [
            makeLayer({ ...white, name:'Hold', mask:['head1'] }),
            makeLayer({ ...white, name:'Sweep', mask:['head1'], panSpin:.5, tiltSpin:-.5,
                strobe:{mode:'strobe',rate:12} }),
            makeLayer({ ...white, name:'Downbeat', mask:['head0'],
                strobe:{mode:'pulse',rate:13,duty:.36,tube:.72},
                program:{origin:'assistant',fields:{strobe:'operator'}} }),
        ];
        process.stdout.write(j('./src/studio/tourShow.ts').serializeTourShow(
            j('./src/studio/model.ts').validateShow(s)));
    """], cwd=Path(__file__).resolve().parents[1])


def run(page, base, evidence):
    q = page.locator
    errors = []
    page.context.route('**/*', lambda route: route.continue_() if (
        route.request.method in ('GET', 'HEAD') and route.request.url.startswith(base)
        and '/api/' not in route.request.url) else route.abort())
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def export(selector):
        with page.expect_download() as result:
            q(selector).click()
        return result.value.path().read_bytes()

    page.goto(base + '?show=desk&paused=1', wait_until='domcontentloaded')
    q('button.project').click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=open]').click()
    picker.value.set_files(dict(name='Accents.show.json', mimeType='application/json', buffer=fixture_study()))
    expect(q('button.project span')).to_have_text('Shutter rehearsal')
    q('[data-act=design]:visible').first.click()
    shutter = q('[data-key="strobe.mode"]')

    def reveal():
        details = shutter.locator('xpath=ancestor::details[1]')
        if not details.evaluate('e=>e.open'):
            details.locator('summary').first.click()

    reveal()
    expect(shutter).to_have_value('inherit')
    shutter.select_option('open')
    tube = q('[data-key="strobe.tube"]')
    expect(tube).to_have_value('0')
    for axis in ('panSpin', 'tiltSpin'):
        reveal()
        q('[data-act="stopSpin:' + axis + '"]').click()
        expect(q('[data-spin="' + axis + '"] output')).to_have_text('0%')
    stopped = download(page)
    hold = stopped['cues'][0]['layers'][0]
    assert hold['strobe'] == dict(mode='open', rate=0, tube=0)
    assert hold['panSpin'] == hold['tiltSpin'] == 0
    assert all(hold['program']['fields'][key] == 'operator' for key in ('panSpin', 'tiltSpin', 'strobe'))
    reveal()
    q('[data-act="inheritSpin:panSpin"]').click()
    assert 'panSpin' not in download(page)['cues'][0]['layers'][0]
    q('#undo').click()
    assert download(page) == stopped
    reveal()
    shutter.select_option('inherit')
    assert 'strobe' not in download(page)['cues'][0]['layers'][0]
    q('#undo').click()
    assert download(page) == stopped
    print('PASS explicit shutter and motor stops, inherit and single undo')

    files = '[data-act=files]:visible'
    q(files).first.click()
    mvr = export('#dialog [data-act=exportMvr]')
    page.keyboard.press('Escape')
    q(files).first.click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=importMvr]').click()
    picker.value.set_files(dict(name='Return.mvr', mimeType='application/zip', buffer=mvr))
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
    q('#mi-base').set_input_files(dict(name='Base.mvr', mimeType='application/zip', buffer=mvr))
    expect(q('#mi-ancestor')).to_contain_text('Base.mvr')
    if not q('#mi-production').evaluate('e => e.open'):
        q('#mi-production summary').first.click()
    q('#mi-unit').select_option(index=0)
    q('#mi-mode-review > details > summary').press('Enter')
    impact = q('#mi-mode-impact')
    for key, fit in [('jdc1-easy-11', False), ('jdc1-normal-23', True)]:
        q('#mi-mode-search').fill(key)
        row = q('#mi-mode-review [data-mode-key="' + key + '"]')
        expect(row).to_have_attribute('data-fit', str(fit).lower())
        row.locator('[data-mode-inspect]').press('Enter')
        expect(impact).to_be_visible()
        q('#mi-impact-filter').select_option('protected')
        q('#mi-impact-search').fill('Downbeat')
        rows = impact.locator('[data-impact-status]')
        expect(rows).to_have_count(3)
        expect(q('#mi-adapt')).to_have_count(0)
        report = json.loads(export('#mi-mode-report').decode('utf-8-sig'))
        assert report['fit'] == fit
        trace = [r for r in report['impact']['rows'] if r['attribute'] == 'strobe']
        assert len(trace) == 3
        assert all(r['protected'] and r['owner'] == 'operator' and (r['status'] != 'blocked') == fit for r in trace)
        for width in (390, 1440):
            page.set_viewport_size(dict(width=width, height=940))
            assert impact.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
            capture(key + '-' + str(width))
        if not fit:
            expect(q('#mi-impact-stage')).to_have_count(0)
            q('#mi-impact-close').press('Enter')
    q('#mi-impact-stage').press('Enter')
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('1 replacement')
    print('PASS blocked missing controls, protected reports and compatible mode staging')

    if not q('#mi-audition').evaluate('e => e.open'):
        q('#mi-impact').click()
    q('#mi-cue').select_option('main/0')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    q('#mi-channels > summary').click()
    q('#mi-channel-filter').select_option('all')

    def channels(virtual):
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on' if virtual else 'replacements muted')
        table = export('#mi-channel-export').decode('utf-8-sig')
        if evidence:
            (evidence / ('virtual.csv' if virtual else 'muted.csv')).write_text(table, encoding='utf-8')
        entries = {int(r['Channel']): r for r in csv.DictReader(io.StringIO(table))}
        assert len(entries) == 69
        for side, slots, values in [
            ('Before', [46, 56, 53], [128, 92, 184]),
            ('After', [45, 44, 47], [132, 92, 184] if virtual else [0, 0, 0]),
            ('Before', [106, 107, 108], [0, 0, 15]),
            ('After', [106, 107, 108], [0, 0, 15]),
        ]:
            got = [int(entries[n][side + ' byte']) for n in slots]
            assert got == values, (side, slots, got, values)

    channels(False)
    q('#mi-virtual').check()
    channels(True)
    for address, texts in [('U1.045', ('Downbeat', 'Operator', 'Protected', 'Pulse 13 Hz')),
                           ('U1.106', ('Hold', 'Stop', 'Sweep', 'Overridden'))]:
        q('#mi-channel-search').fill(address)
        q('button.mi-channel-row').first.click()
        detail = q('#mi-channel-detail .mi-channel-sides > div').last
        for label in texts:
            expect(detail).to_contain_text(label)
        detail.scroll_into_view_if_needed()
        capture(address)
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    approved = download(page)
    assert not approved['fixtures'][0]['enabled']
    assert approved['fixtures'][0]['personality']['catalog'] == 'jdc1-normal-23'
    assert approved['cues'] == stopped['cues']
    q('#undo').click()
    assert download(page) == stopped
    q('#redo').click()
    assert download(page) == approved
    assert not errors, errors
    print('PASS muted and virtual DMX exports, control ownership, apply, undo and redo')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5266/')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    address = urlsplit(args.url)
    if (not __debug__ or address.scheme not in ('http', 'https') or address.username is not None
            or address.hostname not in ('localhost', '127.0.0.1', '::1') or address.query or address.fragment):
        parser.error('Use a loopback Studio preview with Python assertions enabled.')
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport=dict(width=1440, height=940), locale='en-US',
                                 service_workers='block', reduced_motion='reduce'),
                args.url.rstrip('/') + '/', args.evidence)
        finally:
            browser.close()
