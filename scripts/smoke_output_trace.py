"""Exercise the output review with the real browser worker and the Nightfall score."""
import argparse
import csv
from playwright.sync_api import sync_playwright, expect

args = argparse.ArgumentParser(description=__doc__)
args.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
args.add_argument('--full', action='store_true', help='Also run all 7,309 ticks and check fade spill.')
options = args.parse_args()


def exported(page):
    with page.expect_download() as result:
        page.locator('#ot-csv').click()
    with result.value.path().open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def rehearse(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(e.stack))
    page.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())
    page.set_default_timeout(15000)
    q = page.locator
    page.goto(options.base.rstrip('/') + '/?show=nightfall&mix=voices&panel=output&at=32',
              wait_until='domcontentloaded', timeout=30000)
    expect(q('#ot-outside')).to_contain_text('12 fixtures outside Backline', timeout=30000)
    expect(q('.ot-summary b')).to_have_text(['60', '2,352', '6'])
    expect(q('#ot-group')).to_have_value('rim')
    q('[data-attribute=color]').click()
    expect(q('#ot-matches')).to_contain_text('Color')
    q('[data-attribute=color]').click()
    q('#ot-outside').click()
    expect(q('#ot-matches')).to_have_text('12 fixtures')
    q('#ot-solo').click()
    expect(q('#sa-isolated')).to_have_text('12 isolated')
    q('.ot-peak').first.click()
    expect(q('.ot-peak.chosen')).to_have_count(1)
    rows = exported(page)
    assert len(rows) == len({r['Fixture ID'] for r in rows}) == 60
    assert sum(r['Outside group'] == 'yes' for r in rows) == 12
    assert all(r['Changed controls'] for r in rows)
    assert {r['Samples'] for r in rows} == {'300'}
    for w in [320, 390, 768, 1440]:
        page.set_viewport_size({'width': w, 'height': 850})
        for selector in ['.sa-heading', '#sa-output-panel']:
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (w, selector)

    q('#ot-steps summary').click()
    q('[data-omit="1"]').click()
    expect(q('#ot-trial')).to_contain_text('Outside group 12 → 0', timeout=25000)
    expect(q('.ot-summary b')).to_have_text(['48', '2,304', '5'])
    expect(q('#sa-isolated')).to_be_hidden()
    expect(q('#ot-outside')).to_have_text('All changes within this group')
    q('[data-scope=show]').click()
    q('#ot-stop').click()
    expect(q('#ot-result')).to_contain_text('cancelled')
    if options.full:
        q('[data-scope=show]').click()
        expect(q('#ot-jump option').first).to_have_text('2 of 32 cue windows changed', timeout=210000)
        rows = exported(page)
        assert len(rows) == 48
        assert all(r['Outside group'] == 'no' and r['Samples'] == '7309' for r in rows)
        assert all(r['Changed controls'] == 'Color' for r in rows)
        assert all(30.20 < float(r['First seconds']) < 31 and 37.704 < float(r['Last seconds']) < 39
                   for r in rows)
        print('Whole show passed with 48 fixtures, 7,309 frames and a fade into cue 8.')
    q('[data-scope=cue]').click()
    q('#ot-undo').click(timeout=25000)
    expect(q('#ot-outside')).to_contain_text('12 fixtures outside', timeout=25000)
    page.keyboard.press('Escape')
    expect(q('#sa-output-panel')).to_be_hidden()
    expect(q('#dialog')).to_be_visible()

    # Reopening a cue check after moving the playhead must not reuse a stale result.
    q('#sa-cue').select_option('7')
    q('#sa-output').click()
    expect(q('#ot-result')).to_contain_text('Cue 8', timeout=25000)
    page.keyboard.press('Escape')
    q('#sa-cue').select_option('6')
    q('#sa-lines').fill('cue 7 layer 1 level 0%')
    expect(q('#sa-output')).to_be_hidden()
    q('#sa-review').click()
    q('#sa-output').click()
    expect(q('.ot-summary b').first).to_have_text('0', timeout=25000)
    expect(q('.ot-hint')).to_contain_text('Backline strips')
    q('[data-scope=frame]').click()
    expect(q('#ot-result')).to_contain_text('One seek sample')
    assert not errors, errors
    print('Cue, frame, isolation, CSV, phone, omit, undo, cancel, changed cue and masked layer passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        rehearse(browser.new_page(viewport={'width': 1440, 'height': 920}, locale='en-US',
                                  service_workers='block', reduced_motion='reduce'))
    finally:
        browser.close()
