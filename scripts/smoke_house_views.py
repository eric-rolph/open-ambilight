"""Check seat navigation and the editable Nightfall plot in muted, isolated Chrome."""
import argparse
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
base = parser.parse_args().base.rstrip('/') + '/'


def inspect(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(error.stack))
    page.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())
    # Intercept the application copy button, leaving the operator's clipboard untouched.
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
      value:{writeText:async text=>window.bookmark=text}
    })""")
    page.set_default_timeout(14000)
    q = page.locator
    page.goto(base+'?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32',
              wait_until='domcontentloaded', timeout=30000)
    expect(q('#hv-row')).to_have_value('36')
    expect(q('#hv-seat')).to_have_value('94')
    expect(q('#hv-map [data-row]')).to_have_count(70)
    expect(q('#stage-gpu')).to_be_visible()
    expect(q('#hv-crowd')).to_have_value('seated')
    expect(q('#hv-stand')).to_have_attribute('aria-pressed','true')
    expect(q('#hv-angle')).to_contain_text('°')
    q('[data-act=buildSet]').click()
    expect(q('[data-sc=camera]')).to_have_value('current')
    expect(q('[data-sc=totals]')).to_have_text('400 / 400 attached')
    page.keyboard.press('Escape')
    expect(q('#house-view')).to_be_visible()
    q('#hv-keep').click()
    q('#hv-map').press('ArrowLeft')
    expect(q('#hv-seat')).to_have_value('95')
    q('#hv-at-mix').click()
    expect(q('[data-act=camera]')).to_contain_text('Mix position')
    q('#hv-at-bowl').click()
    expect(q('[data-act=camera]')).to_contain_text('Full bowl')
    q('#hv-recall').click()
    expect(q('[data-act=camera]')).to_contain_text('Row 36 · Seat 94')
    q('#hv-map').click(position={'x':98,'y':150})
    assert q('#hv-row').input_value() != '36'
    q('#hv-row').fill('11')
    q('#hv-row').press('Enter')
    expect(q('#hv-gap')).to_contain_text('Mix area')
    q('#hv-seat').fill('53')
    q('#hv-seat').press('Enter')
    assert q('#hv-seat').input_value() != '53'
    q('#hv-row').fill('70')
    q('#hv-row').press('Enter')
    q('#hv-seat').fill('24')
    q('#hv-seat').press('Enter')
    expect(q('[data-step="seat+"]')).to_be_disabled()
    q('#hv-crowd').select_option('standing')
    q('#hv-sit').click()
    q('#hv-fit').click()
    q('#scene').hover()
    page.mouse.wheel(0,-320)
    page.wait_for_timeout(120)
    q('#hv-copy').click()
    expect(q('#hv-copy')).to_have_text('Copied')
    saved = page.evaluate('window.bookmark')
    args = parse_qs(urlparse(saved).query)
    assert args['row'] == ['70'] and args['seat'] == ['24'] and args['crowd'] == ['standing']
    assert args['lens'] == ['fit'] and float(args['zoom'][0]) > 1 and 'eye' not in args
    page.goto(saved, wait_until='domcontentloaded')
    expect(q('#hv-row')).to_have_value('70')
    expect(q('#hv-seat')).to_have_value('24')
    expect(q('#hv-sit')).to_have_attribute('aria-pressed','true')
    expect(q('#hv-crowd')).to_have_value('standing')
    play = q('[data-act=play]').first
    clock = q('#time')
    start = clock.inner_text()
    play.click()
    expect(clock).not_to_have_text(start)
    q('#hv-at-mix').click()
    expect(q('[data-act=camera]')).to_contain_text('Mix position')
    expect(clock).not_to_have_text(clock.inner_text())
    q('#hv-at-seat').click()
    expect(q('[data-act=camera]')).to_contain_text('Row 70 · Seat 24')
    expect(clock).not_to_have_text(clock.inner_text())
    play.click()
    for w,h in [(320,680),(390,844),(768,960),(1024,768),(1440,920)]:
        page.set_viewport_size({'width':w,'height':h})
        for key in ['#house-view','#camera','#stage','#hv-map']:
            assert q(key).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(key,w)
    q('#hv-hide').click()
    expect(q('#house-view')).to_be_hidden()
    expect(q('[data-act=camera]')).to_contain_text('Row 70')
    expect(q('[data-act=seats]')).to_have_attribute('aria-expanded','false')
    q('[data-act=seats]').click()
    q('#hv-front').click()
    expect(q('[data-act=camera]')).to_contain_text('Front view')
    expect(q('#house-view')).to_be_hidden()
    page.goto(base, wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')
    expect(q('[data-act=camera]')).to_contain_text('Front view')
    q('[data-act=camera]').click()
    q('[data-act="seats:open"]').click()
    expect(q('#hv-map')).to_be_visible()
    q('#hv-crowd').select_option('empty')
    page.keyboard.press('Escape')
    expect(q('#house-view')).to_be_hidden()
    assert not errors, errors
    print('Playback across views, seat map, mix gap, direction keys, sightline pin, standing and seated crowds, lens, link, '
          'Set designer, default camera and five viewport sizes passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        inspect(browser.new_page(viewport={'width':1440,'height':920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'))
    finally:
        browser.close()
