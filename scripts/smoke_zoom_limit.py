"""Exercise the lens rate inspector on Nightfall's 400-fixture rig in isolated Chrome."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(page, base, evidence):
    q = page.locator
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append('Unexpected ' + req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    expect.set_options(timeout=20000)
    page.goto(base + '?show=nightfall&mix=redrocks&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')
    expect(q('button.output')).to_have_text('Preview')
    dialog = q('#dialog')
    rate, sweep = q('#motor-zoomRate'), q('#motor-sweep')
    pan = q('#motor-panRate')
    apply = q('[data-act=motorApply]')

    def save():
        q('button.project').first.click()
        with page.expect_download() as dl:
            q('#dialog [data-act=save]').click()
        data = json.loads(dl.value.path().read_bytes())
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
        return data

    def edit():
        button = q('[data-act=motorTiming]:visible')
        if not button.count():
            row = q('[data-act="fixture:0"]:visible')
            if not row.count():
                q('[data-act="expand:truss"]:visible').click()
            row.click()
        button.click()
        expect(rate).to_be_visible()

    def inspect(name):
        assert dialog.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), name
        if name == 'phone':
            assert dialog.evaluate('e=>e.scrollHeight<=e.clientHeight+1'), name
        if evidence:
            dialog.screenshot(path=evidence / (name + '.png'))

    def accept(button):
        page.once('dialog', lambda pop: pop.accept())
        button.click()
        expect(dialog).to_be_hidden()

    baseline = save()
    first = baseline['fixtures'][0]
    assert 'zoomRate' not in first
    edit()
    expect(rate).to_have_value('')
    expect(sweep).to_have_value('')
    for field, value in [(sweep, '0'), (rate, '3600.01')]:
        field.fill(value)
        apply.click()
        expect(dialog).to_be_visible()
        assert not field.evaluate('el => el.validity.valid')
    for value in ['3600', '0.01', '12']:
        rate.fill(value)
        assert sweep.evaluate('el => el.validity.valid')
    expect(sweep).to_have_value('4')
    sweep.fill('2')
    expect(rate).to_have_value('24')
    pan.fill('119')
    inspect('single')
    apply.click()
    expect(dialog).to_be_hidden()
    one = save()
    assert one['fixtures'] == [dict(first, zoomRate=24, panRate=119), *baseline['fixtures'][1:]]
    edit()
    expect(rate).to_have_value('24')
    expect(sweep).to_have_value('2')
    page.set_viewport_size(dict(width=320, height=660))
    inspect('phone')
    page.set_viewport_size(dict(width=1440, height=900))
    accept(q('[data-act=motorZoomClear]'))
    cleared = save()
    assert cleared['fixtures'] == [dict(first, panRate=119), *baseline['fixtures'][1:]]
    edit()
    pan.fill('')
    sweep.fill('3')
    expect(rate).to_have_value('16')
    scope = q('[data-key=motorScope]')
    scope.select_option('group')
    label = scope.locator('option:checked').inner_text()
    expected = int(label.split('(')[-1].rstrip(')'))
    inspect('group')
    accept(apply)
    bulk = save()
    count = sum(f.get('zoomRate') == 16 for f in bulk['fixtures'])
    assert count == expected > 1
    assert [{k: v for k, v in f.items() if k != 'zoomRate'} for f in bulk['fixtures']] == cleared['fixtures']
    q('button[data-act=undo]:visible').click()
    assert save() == cleared
    q('button[data-act=redo]:visible').click()
    assert save() == bulk
    q('button[data-act=undo]:visible').click()
    q('button.project').first.click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=open]').click()
    picker.value.set_files(dict(name='Lens.show.json', mimeType='application/json',
                                buffer=json.dumps(bulk).encode()))
    expect(dialog).to_be_hidden()
    assert save() == bulk
    expect(q('button.output')).to_have_text('Preview')
    assert not errors, errors
    print(f"{len(bulk['fixtures'])} fixtures · {first['name']} · 2 s = 24°/s · {label} = 16°/s")
    print("Empty, invalid, bounds, clear zoom only, save, group, undo/redo, reopen, 320 px and Preview passed.")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    url = urlsplit(args.base)
    if url.scheme != 'http' or url.hostname not in ('127.0.0.1', 'localhost', '::1'):
        parser.error('A loopback Studio URL is required.')
    if args.evidence:
        args.evidence.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(viewport=dict(width=1440, height=900), locale='en-US',
                                service_workers='block', reduced_motion='reduce')
        try:
            run(page, args.base.rstrip('/') + '/', args.evidence)
        except Exception:
            if args.evidence:
                page.screenshot(path=args.evidence / 'error.png')
            raise
        finally:
            browser.close()
