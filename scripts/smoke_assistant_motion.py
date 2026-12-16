'''Check Assistant motion edits against the full Nightfall homepage in muted Chrome.'''
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1].rstrip('/') + '/' if len(sys.argv) > 1 else 'http://127.0.0.1:5264/'
folder = Path(os.environ['OA_SHOTS']) if os.environ.get('OA_SHOTS') else None
if folder:
    folder.mkdir(exist_ok=True, parents=True)


def run(page):
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route_web_socket('**/*', lambda ws: errors.append(ws.url))
    page.goto(base, wait_until='domcontentloaded')
    q = page.locator
    expect(q('#status')).to_contain_text('400 fixtures')

    def export():
        with page.expect_download() as download:
            page.keyboard.press('Control+s')
        return json.loads(download.value.path().read_bytes())

    def set_field(name, k, value):
        q('#sm-field').select_option(name)
        q('#sm-key').select_option(str(k-1))
        q('#sm-value').fill(str(value))
        q('#sm-preview').click()

    original = export()
    page.keyboard.press('Control+k')
    q('#sa-motion summary').click()
    q('#sm-layer').select_option('1')
    expect(q('#sm-track')).to_have_value('path')
    set_field('x', 2, 34.52)
    expect(q('#sa-lines')).to_have_value('cue 1 layer 2 path mark 2 left 1 m')
    expect(q('#sa-time')).to_have_text('00:01.92')
    q('#sa-before').click()
    expect(q('#sa-time')).to_have_text('00:01.92')
    q('#sa-after').click()
    expect(q('#sa-time')).to_have_text('00:01.92')
    q('#sa-cue').select_option('6')
    q('#sm-layer').select_option('1')
    expect(q('#sm-track')).to_have_value('phrase')
    q('#sm-graph').focus()
    page.keyboard.press('ArrowRight')
    expect(q('#sm-key')).to_have_value('1')
    set_field('at', 3, 0.75)
    expect(q('#sa-time')).to_have_text('00:30.55')
    expected = 'cue 1 layer 2 path mark 2 left 1 m\ncue 7 layer 2 phrase key 3 at 0.75'
    expect(q('#sa-lines')).to_have_value(expected)
    expect(q('#sa-review-area')).to_contain_text('0.75 beats')
    expect(q('#sa-review-area')).to_contain_text('34.52 m')
    set_field('at', 3, 1.4)
    expect(q('#sm-status')).to_contain_text('between beats')
    expect(q('#sa-lines')).to_have_value(expected)
    set_field('zoom', 3, 2)
    expect(q('#sm-status')).to_contain_text('beyond model range')
    expect(q('#sa-lines')).to_have_value(expected)
    set_field('zoom', 3, 10)
    expect(q('#sa-lines')).to_have_value(expected + '\ncue 7 layer 2 phrase key 3 zoom 10')
    q('#sm-undo').click()
    expect(q('#sa-lines')).to_have_value(expected)
    q('#sa-redo').click()
    expect(q('#sa-lines')).to_have_value(expected + '\ncue 7 layer 2 phrase key 3 zoom 10')
    for width in [320, 390, 820, 1520]:
        page.set_viewport_size({'width': width, 'height': 920})
        q('#sa-motion').evaluate("el=>el.scrollIntoView({block:'start'})")
        page.wait_for_timeout(120)
        assert q('.sa-scroll').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), width
        assert q('#sa-motion').evaluate('el=>el.scrollWidth<=el.clientWidth+1'), width
        if folder:
            page.screenshot(path=folder/f'motion-{width}.png')
    q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    edited = export()
    assert edited['fixtures'] == original['fixtures']
    assert edited['cues'][6]['layers'][1]['choreography']['keys'][2]['at'] == .75
    assert edited['cues'][6]['layers'][1]['choreography']['keys'][2]['zoom'] == 10
    assert abs(edited['cues'][0]['layers'][1]['focusPath']['keys'][1]['x']*48-34.52) < 1e-8
    q('#undo').click()
    assert export() == original
    q('#redo').click()
    assert export() == edited
    page.reload(wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')
    assert export() == edited
    assert not errors, errors
    print('Paths, release timing, zoom limits, frozen comparisons, draft history, one undo, redo, reopen and four widths passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    page = browser.new_page(viewport={'width': 1520, 'height': 920}, reduced_motion='reduce', service_workers='block')
    try:
        run(page)
    except Exception:
        if folder:
            page.screenshot(path=folder/'failure.png')
            print(page.locator('#sa-motion').inner_text()[-450:] if page.locator('#sa-motion').count() else '')
        raise
    finally:
        browser.close()
