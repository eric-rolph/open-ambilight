"""Review the paired Nightfall drawings and inspect a paused DMX frame in isolated Chrome.

Set OA_SHOTS to a private folder for screenshots. All files come from the bundled demo.
"""

import argparse
import csv
from io import StringIO
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import partial_return


def run(page, base):
    q = page.locator
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(25000)

    def restrict(route):
        request = route.request
        if request.method not in ('GET', 'HEAD'):
            errors.append(request.method)
        elif request.url.startswith(base) and '/api/' not in request.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))

    def screenshot(name):
        if dest := os.environ.get('OA_SHOTS'):
            Path(dest).mkdir(parents=True, exist_ok=True)
            q('#mi-channels').evaluate("el => el.scrollIntoView({block: 'center'})")
            q('#mi-channels').screenshot(path=Path(dest) / (name + '.png'))

    def download(menu, action):
        q(menu).first.click()
        with page.expect_download() as result:
            q(f'#dialog [data-act={action}]').click()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return result.value.path().read_bytes()

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded', timeout=60000)
    q('button.project').wait_for()
    if q('#play').get_attribute('title').startswith('Pause'):
        q('#play').click()
    before = download('button.project', 'save')
    show = json.loads(before)
    assert len(show['fixtures']) == 400 and len(show['cues']) == 32
    head = show['fixtures'][0]
    assert head['dmxUniverse'] == head['dmxChannel'] == 1
    assert head['personality']['channels'][34]['name'] == 'Fixed gobo'
    assert show['cues'][0]['tracking'][head['id']]['fixedGobo']['owner'] == 'operator'
    original = download('[data-act=files]:visible', 'exportMvr')
    page.keyboard.press('/')
    q('.sm-search input').fill('CAD revision')
    with page.expect_file_chooser() as picker:
        q('.sm-search input').press('Enter')
    picker.value.set_files(mvr('Partial.mvr', partial_return(original)))
    expect(q('#mi-pair-status')).to_contain_text('398 verified by ID', timeout=25000)
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-base').set_input_files(mvr('Original.mvr', original))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
    q('select[data-pair="0"]').select_option('0')
    q('select[data-pair="399"]').select_option('add')
    q('select[data-template="399"]').select_option('2')
    q('#mi-retain').check()
    expect(q('#mi-summary')).to_contain_text('401 in revised patch')
    q('#mi-impact').click()
    q('#mi-cue').select_option('main/0')
    expect(q('#mi-delta')).to_contain_text('65 added', timeout=25000)
    print('PASS paired 398 UUIDs and one moved fixture, retained one and added one muted spare.')

    # Observe rendered samples, including the rollover. Polling at animation
    # speed or sleeping for the loop length can miss the first shared tick.
    seconds = q('#mi-seconds')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled(timeout=25000)
    expect(seconds).to_have_text('+0.000 s')
    for tick in range(1, 5):
        q('#mi-step').click()
        expect(seconds).to_have_text(f'+{tick * .025:.3f} s')
        if tick == 1:
            q('#mi-loop-in').press('Enter')
    q('#mi-loop-out').press('Enter')
    expect(q('#mi-loop-enable')).to_have_attribute('aria-pressed', 'true')
    expect(q('#mi-loop-range')).to_contain_text('0.025')
    expect(q('#mi-loop-range')).to_contain_text('0.100')
    seconds.evaluate("""el => {
        window.ages = [];
        window.ageObserver = new MutationObserver(() => {
            const value = Math.round(parseFloat(el.textContent) * 1000);
            if (value !== window.ages.at(-1)) window.ages.push(value);
        });
        window.ageObserver.observe(el, {childList:true, characterData:true, subtree:true});
    }""")
    play = q('#mi-play')
    play.click()
    expect(play).to_have_text('Pause')
    page.wait_for_function('window.ages.length >= 7')
    ticks = page.evaluate('() => { window.ageObserver.disconnect(); return window.ages.slice(0,7); }')
    assert ticks == [25, 50, 75, 25, 50, 75, 25], ticks
    q('#mi-channels > summary').click()
    expect(play).to_have_text('Play cue')
    expect(q('#mi-channel-export')).to_be_enabled(timeout=25000)
    frozen = seconds.inner_text()
    assert frozen in ('+0.025 s', '+0.050 s', '+0.075 s'), frozen
    q('#mi-loop-reset').click()
    expect(q('#mi-loop-enable')).to_have_attribute('aria-pressed', 'false')
    expect(q('#mi-loop-range')).to_contain_text('Whole cue')
    print('PASS actual in/out playback ticks', ticks, 'ms, opening channels paused at', frozen)

    search = q('#mi-channel-search')
    filters = q('#mi-channel-filter')
    rows = q('button.mi-channel-row')
    detail = q('#mi-channel-detail')
    filters.select_option('added')
    search.fill('U1.035')
    expect(rows).to_have_count(0)
    expect(q('#mi-channel-export')).to_be_disabled()
    q('#mi-channel-all').click()
    expect(filters).to_have_value('all')
    expect(search).to_have_value('U1.035')
    expect(rows).to_have_count(1)
    rows.first.click()
    expect(rows.first).to_have_attribute('aria-pressed', 'true')
    for side in ['Studio', 'Proposed']:
        panel = detail.locator('.mi-channel-sides > div').filter(has_text=side)
        for label in ['Fixed gobo', 'Tracked target', 'Cue 1', 'Move', 'Operator', 'Next instruction']:
            expect(panel).to_contain_text(label)
    for width in [320, 390, 768, 1440]:
        page.set_viewport_size(dict(width=width, height=920))
        for selector in ['#mi-audition', '#mi-loop', '#mi-channels', '#mi-channel-detail', '#mi-body']:
            assert q(selector).evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (selector, width)
        screenshot(f'channel-source-{width}')
    expect(seconds).to_have_text(frozen)
    print('PASS U1.035 recalled a tracked operator gobo from cue 1 at 320, 390, 768 and 1440 px.')
    detail.get_by_role('button', name='Close detail').click()
    expect(rows.first).to_be_focused()
    expect(detail).to_be_hidden()

    def check_added(state):
        expect(q('#mi-proposed-label')).to_contain_text('new units ' + state)
        expect(q('#mi-channel-status')).to_contain_text('new units ' + state, timeout=25000)
        expect(q('#mi-channel-export')).to_be_enabled(timeout=25000)
        with page.expect_download() as result:
            q('#mi-channel-export').click()
        text = result.value.path().read_text(encoding='utf-8-sig')
        header, *values = csv.reader(StringIO(text))
        assert len(values) == 65 and all(len(row) == len(header) for row in values), len(values)
        report = list(csv.DictReader(StringIO(text)))
        assert [int(r['Channel']) for r in report] == list(range(1, 66))
        assert all(int(r['Universe']) == 102 and r['Status'].lower() == 'added' for r in report)
        assert all(r['Review'] == 'Cue rehearsal' and r['Cue or step'] == '1' for r in report)
        assert all(f"+{float(r['Elapsed seconds']):.3f} s" == frozen for r in report)
        assert all('new units ' + state in r['Proposal'] for r in report)
        assert all(r['Before byte'] == r['Before ID'] == '' and r['After ID'] for r in report)
        enabled = 'Yes' if state == 'simulated' else 'No'
        assert all(r['After enabled'] == enabled for r in report)
        output = [int(r['After byte']) for r in report]
        assert all(0 <= v <= 255 for v in output)
        expect(seconds).to_have_text(frozen)
        return output

    search.fill('U102')
    filters.select_option('added')
    expect(q('#mi-channel-count')).to_contain_text('of 65')
    screenshot('channel-added')
    # Verify all pages in DMX order, then export from the short last page.
    addresses = []
    while True:
        page_rows = rows.all_inner_texts()
        assert page_rows and all('Added' in row and 'Unassigned' in row for row in page_rows)
        addresses.extend(row.split()[0] for row in page_rows)
        assert len(addresses) <= 65
        if q('#mi-channel-next').is_disabled():
            break
        q('#mi-channel-next').click()
    assert addresses == [f'U102.{i:03d}' for i in range(1, 66)], addresses
    muted = check_added('muted')
    assert muted[0] == 0
    q('#mi-virtual-add').check()
    expect(q('#mi-delta')).to_contain_text('65 added', timeout=25000)
    simulated = check_added('simulated')
    assert muted != simulated, 'Virtual spare did not refresh the exported frame'
    q('#mi-virtual-add').uncheck()
    expect(q('#mi-delta')).to_contain_text('65 added', timeout=25000)
    assert check_added('muted') == muted, 'Returning to the muted preview changed the frame'
    print('PASS 65 U102 added rows, blank before bytes, explicit zeros and virtual spare round trip.')
    filters.select_option('all')
    search.fill('DMX U1.002')
    expect(rows).to_have_count(1)
    search.press('ArrowDown')
    expect(rows.first).to_be_focused()
    rows.first.press('Enter')
    expect(detail.locator('button')).to_be_focused()
    expect(detail).to_contain_text('16-bit value')
    expect(detail).to_contain_text('Coarse #1')
    expect(detail).to_contain_text('Fine #2')
    q('#mi-step').click()
    advanced = f"+{float(frozen.split()[0]) + .025:.3f} s"
    expect(seconds).to_have_text(advanced)
    expect(q('#mi-channel-status')).to_contain_text(advanced)
    expect(detail).to_contain_text('16-bit value')
    expect(rows.first).to_have_attribute('aria-pressed', 'true')
    screenshot('channel-word')
    search.fill('U26.086')
    rows.first.click()
    expect(detail).to_contain_text('Cell 20 red')
    expect(detail).to_contain_text('Cell 20 color')
    print('PASS 16-bit paired pan stayed selected across a step and cell 20 showed independent inputs.')
    q('#dialog footer [data-act=close]').click()
    expect(q('#dialog')).to_be_hidden()
    assert download('button.project', 'save') == before, 'Cancel changed the original Studio file'
    assert not errors, errors
    print('PASS cancel preserved the exact show bytes, no network writes or page errors.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    base = parser.parse_args().base.rstrip('/') + '/'
    url = urlsplit(base)
    public_demo = base == 'https://eric-rolph.github.io/open-ambilight/'
    if (not __debug__ or url.scheme not in ('http', 'https') or url.query or url.fragment
            or (not public_demo and url.hostname not in ('127.0.0.1', '::1', 'localhost'))):
        parser.error('Use a loopback preview or the official demo with Python assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base)
        finally:
            browser.close()
