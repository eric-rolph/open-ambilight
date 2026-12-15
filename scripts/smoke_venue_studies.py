"""Exercise all six venue projects, direct links and a touring truss edit in muted Chrome."""
import argparse
import json
import math

from playwright.sync_api import expect, sync_playwright

args = argparse.ArgumentParser(description=__doc__)
args.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
base = args.parse_args().base.rstrip('/') + '/'
rooms = [('redrocks', 64, 400), ('sydney', 40, 64), ('orlando', 12, 72)]


def export_show(page):
    page.locator('button.quick-new').click()
    with page.expect_download() as download:
        page.locator('#dialog [data-act=save]').click()
    page.keyboard.press('Escape')
    return json.loads(download.value.path().read_text(encoding='utf-8-sig'))


def move_truss(page):
    before = export_show(page)
    which, bar = next((i, p) for i, p in enumerate(before['set'])
                      if p['name'].startswith('Tour · ') and p['kind'] == 'truss')
    hung = set(bar['hung'])
    assert len(hung) == 24
    q = page.locator
    q('[data-act=buildSet]').click()
    expect(q('[data-sc=totals]')).to_have_text('400 / 400 attached')
    q('[data-sc=selection]').select_option(str(which))
    expect(q('[data-sc=count]')).to_have_text('24 attached')
    q('[data-sc=object]').click()
    y = q('[data-field=y]')
    original = y.input_value()
    target = round(bar['y'] - 0.25, 4)
    y.fill(str(target))
    y.press('Enter')
    q('[data-sc=undo]').click()
    expect(y).to_have_value(original)
    q('[data-sc=redo]').click()
    expect(y).to_have_value(str(target))
    q('[data-sc=apply]').click()
    after = export_show(page)
    assert after['set'][which]['y'] == target
    assert after['cues'] == before['cues']
    for a, b in zip(before['fixtures'], after['fixtures'], strict=True):
        if a['id'] in hung:
            assert math.isclose(b['y'], a['y'] + 0.25 / before['venue']['height'])
            assert (a['id'], a['dmxUniverse'], a['dmxChannel']) == (b['id'], b['dmxUniverse'], b['dmxChannel'])
        else:
            assert a == b
    print('Set designer moved 24 tour fixtures. Undo, redo, export, patch and unchanged house passed.')


def rehearse(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(error.stack))
    page.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
    page.set_default_timeout(15000)
    q = page.locator
    page.goto(base, wait_until='domcontentloaded', timeout=30000)
    projects = {}
    for room, house, total in rooms:
        for key, count in [(room + '-house', house), (room, total)]:
            q('button.quick-new').click()
            q(f'[data-template="{room}"]').click()
            q('[data-key=venuePackage]').select_option(key)
            expect(q('[data-key=template]')).to_have_value(key)
            expect(q('#package-summary')).to_contain_text(f'{house} house fixtures')
            for width in [320, 390, 1440]:
                page.set_viewport_size({'width': width, 'height': 900})
                assert q('#dialog').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (key, width)
            q('#dialog [data-act=create]').click()
            expect(q('#status')).to_contain_text(f'{count} fixtures')
            projects[key] = (count, q('button.project span').inner_text())
    print('Six venue templates passed with house and touring packages and narrow layouts.')
    for key, (count, title) in projects.items():
        page.goto(base + '?show=' + key, wait_until='domcontentloaded', timeout=30000)
        expect(q('#status')).to_contain_text(f'{count} fixtures', timeout=30000)
        expect(q('button.project span')).to_have_text(title)
        if key == 'redrocks':
            move_truss(page)
    print('All six deep links matched the projects created through New show.')
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        rehearse(browser.new_page(viewport={'width': 1440, 'height': 900}, locale='en-US',
                                  service_workers='block', reduced_motion='reduce'))
    finally:
        browser.close()
