"""Compare a lighting draft in isolated Chrome without contacting model providers."""
import sys
from playwright.sync_api import expect, sync_playwright

site = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5264').rstrip('/') + '/'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    p = browser.new_page(viewport={'width': 1920, 'height': 1080},
                         reduced_motion='reduce', service_workers='block')
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.route('**/*', lambda r: r.continue_() if r.request.url.startswith(site)
            and r.request.method == 'GET' else r.abort())
    q = p.locator
    p.goto(site + '?show=nightfall&mix=showcase&at=31.3&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=25000)
    p.keyboard.press('Control+k')
    words = q('#sa-light-words')
    expect(words).to_be_visible(timeout=20000)
    before = q('[data-audition="before"]')
    after = q('[data-audition="after"]')
    expect(before).to_have_count(0)
    words.fill('Make the first drop ember with 70% motion')
    q('#sa-light-preview').click()
    expect(before).to_contain_text('Motion 100%')
    expect(after).to_contain_text('Ember')
    expect(after).to_contain_text('Motion 70%')
    expect(after).to_have_attribute('aria-pressed', 'true')
    q('#sa-play').click()
    expect(q('#sa-play')).to_have_attribute('aria-label', 'Play preview')
    p.wait_for_timeout(200)
    at = q('#sa-time').inner_text()
    before.press('Enter')
    expect(before).to_be_focused()
    expect(before).to_have_attribute('aria-pressed', 'true')
    expect(q('#sa-before')).to_have_attribute('aria-pressed', 'true')
    expect(q('#sa-apply')).to_have_text('View proposal')
    after.click()
    expect(q('#sa-after')).to_have_attribute('aria-pressed', 'true')
    expect(q('#sa-apply')).to_have_text('Apply changes')
    p.wait_for_timeout(200)
    expect(q('#sa-time')).to_have_text(at)
    q('#sa-before').click()
    expect(after).to_have_attribute('aria-pressed', 'false')
    q('#sa-after').click()
    expect(after).to_have_attribute('aria-pressed', 'true')
    for width in [760, 375, 320]:
        p.set_viewport_size({'width': width, 'height': 830})
        assert q('#sa-target-info').evaluate(
            "x=>[x,...x.querySelectorAll('button')].every(e=>e.scrollWidth<=e.clientWidth+1)")
    q('#sa-clear').click()
    expect(after).to_have_count(0)
    assert not errors, errors
    browser.close()
    print('Pass · original and draft controls, paused clock, keyboard, narrow layouts and clear')
