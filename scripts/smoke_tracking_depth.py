"""Rehearse independent attribute edits in an isolated, muted, loopback-only browser."""
import argparse
import json
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def download(page):
    page.locator('button.project').click()
    with page.expect_download() as export:
        page.locator('#dialog [data-act=save]').click()
    data = json.loads(export.value.path().read_text(encoding='utf-8-sig'))
    page.keyboard.press('Escape')
    return data


def rehearse(page, base):
    q = page.locator
    page.set_default_timeout(10000)
    page.goto(base.rstrip('/') + '/?show=tracking&cue=2', wait_until='domcontentloaded')
    expect(q('#tk-title')).to_contain_text('Q02', timeout=20000)

    def bank(name):
        q(f'[data-t-bank="{name}"]').click()

    def cell(cue, attr):
        return q(f'[data-t-index="{cue-1}"] [data-t-lane="{attr}"]')

    def layout():
        for width in (320, 390, 768, 1440):
            page.set_viewport_size({'width': width, 'height': 880})
            for selector in ('#dialog', '#tk', '#tk-banks', '#tk-cells', '#tk-table',
                             '#tk-gobo', '#tk-wheel', '#tk-ops', '#tk-editor', '.tk-foot'):
                element = q(selector)
                if element.is_visible():
                    assert element.evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (width, selector)
            for key in ('stage', 'save'):
                assert q('#tk-'+key).evaluate('''e=>{
                    const box=e.getBoundingClientRect();
                    return box.top>=0 && box.bottom<=innerHeight &&
                        (e.disabled || e.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)));
                }'''), (width, key)

    # Reel in independently on a profiled head. Errors must never enter the draft.
    expect(q('#tk-hardware')).to_contain_text('Rivale')
    expect(q('[data-t-bank=emitters]')).to_be_disabled()
    bank('position')
    expect(cell(2, 'pan')).to_contain_text('18°')
    expect(cell(3, 'pan')).to_contain_text('Restore')
    q('#tk-degrees').fill('-37.25')
    expect(q('#tk-impact')).to_contain_text('18° → -37.25°')
    q('[data-t-attr=tilt]').click()
    expect(cell(2, 'pan')).to_contain_text('-37.25°')
    q('#tk-degrees').fill('91')
    expect(q('#tk-save')).to_be_disabled()
    expect(q('#tk-impact')).to_contain_text('90°')
    q('#tk-degrees').fill('-14')
    q('#tk-protect').uncheck()
    bank('beam')
    expect(q('#tk-degrees')).to_have_attribute('min', '4')
    expect(q('#tk-degrees')).to_have_attribute('max', '52')
    q('#tk-degrees').fill('3')
    expect(q('#tk-stage')).to_be_disabled()
    expect(q('#tk-impact')).to_contain_text('4° to 52°')
    q('#tk-degrees').fill('15.5')
    q('[data-t-attr=gobo]').click()
    expect(q('#tk-hint')).to_contain_text('Preview only')
    expect(q('[data-t-gobo]')).to_have_count(6)
    q('[data-t-gobo=dots]').click()
    q('[data-t-op=only]').click()
    expect(q('#tk-impact')).to_contain_text('Q03 Petals')
    layout()
    q('#tk-stage').click()
    expect(cell(2, 'gobo')).to_contain_text('Dots')
    expect(cell(3, 'gobo')).to_contain_text('Restore')
    expect(cell(4, 'gobo')).to_contain_text('Linear bars')
    # Preview artwork never selects hardware. A factory move requires an explicit slot.
    bank('wheels')
    expect(q('#tk-wheel-note')).to_contain_text('Physical wheel')
    expect(q('[data-t-attr=fixedGobo]')).to_be_enabled()
    expect(q('[data-t-attr=indexedGobo]')).to_be_enabled()
    expect(cell(2, 'fixedGobo')).to_contain_text('Patch')
    expect(q('[data-t-slot][aria-pressed=true]')).to_have_count(0)
    q('[data-t-op=only]').click()
    expect(q('#tk-impact')).to_contain_text('Choose a factory slot')
    expect(q('#tk-stage')).to_be_disabled()
    expect(q('#tk-save')).to_be_disabled()
    tunnel = q('[data-t-slot="rivale-42:1"]')
    expect(tunnel).to_contain_text('Tunnel')
    expect(tunnel).to_contain_text('DMX 14')
    tunnel.click()
    expect(q('#tk-impact')).to_contain_text('Q03 Patch')
    layout()
    q('#tk-stage').click()
    expect(cell(2, 'fixedGobo')).to_contain_text('Tunnel')
    expect(cell(3, 'fixedGobo')).to_contain_text('Restore')
    expect(q('#tk-protect')).to_be_checked()
    expect(tunnel).to_have_attribute('aria-current', 'true')
    expect(tunnel).to_have_attribute('aria-pressed', 'false')
    cell(4, 'fixedGobo').click()
    q('[data-t-slot="rivale-42:0"]').click()
    cell(5, 'fixedGobo').click()
    q('[data-t-op=release]').click()
    expect(q('#tk-explain')).to_contain_text('patched wheel')
    q('#tk-stage').click()
    expect(cell(4, 'fixedGobo')).to_contain_text('Open')
    expect(cell(5, 'fixedGobo')).to_contain_text('Release')
    cell(2, 'fixedGobo').click()
    q('[data-t-attr=indexedGobo]').click()
    q('[data-t-op=only]').click()
    q('[data-t-slot="rivale-42:2"]').click()
    q('#tk-direction').select_option('reverse')
    q('#tk-rate').fill('33')
    layout()
    q('#tk-stage').click()
    expect(cell(2, 'indexedGobo')).to_contain_text('33%')
    bank('prisms')
    q('[data-t-attr=prism2]').click()
    q('[data-t-op=only]').click()
    q('[data-t-slot="rivale-42:1"]').click()
    q('#tk-direction').select_option('forward')
    q('#tk-rate').fill('45')
    layout()
    q('#tk-stage').click()
    expect(cell(2, 'prism2')).to_contain_text('45%')
    bank('blades')
    q('#tk-blade').select_option('blade4b')
    q('[data-t-op=only]').click()
    q('#tk-percent').fill('23')
    q('#tk-stage').click()
    expect(cell(2, 'blade4b')).to_contain_text('23%')
    q('[data-t-attr=moduleturn]').click()
    q('#tk-percent').fill('-25')
    q('#tk-stage').click()
    layout()
    bank('beam')
    expect(cell(2, 'gobo')).to_contain_text('Dots')
    # A generic head can preview a gobo but has no zoom address.
    q('#tk-find').fill('2')
    expect(q('[data-t-bank=wheels]')).to_be_disabled()
    expect(q('[data-t-attr=zoom]')).to_be_disabled()
    expect(q('[data-t-attr=gobo]')).to_have_attribute('aria-pressed', 'true')

    # First matrix in the rehearsal rig. Program adjacent but independently tracked cells.
    q('#tk-find').fill('193')
    expect(q('[data-t-bank=position]')).to_be_disabled()
    expect(q('[data-t-bank=beam]')).to_be_disabled()
    bank('emitters')
    expect(q('#tk-cell')).to_have_attribute('max', '64')
    expect(q('#tk-prev')).to_be_disabled()
    q('#tk-cell').fill('64')
    q('#tk-cell').press('Enter')
    expect(q('#tk-next')).to_be_disabled()
    q('#tk-percent').fill('71')
    q('[data-t-op=only]').click()
    expect(q('.tk-proposed')).to_have_count(1)
    q('[data-t-attr="cell:64:color"]').click()
    q('#tk-hex').fill('#f67a4d')
    q('#tk-prev').click()
    expect(q('[data-t-attr="cell:63:color"]')).to_have_attribute('aria-pressed', 'true')
    q('#tk-hex').fill('#9addfc')
    q('#tk-stage').click()
    expect(q('#tk-written option')).to_have_count(3)
    q('#tk-written').select_option('64')
    expect(cell(2, 'cell:64:level')).to_contain_text('71%')
    expect(cell(3, 'cell:64:level')).to_contain_text('Restore')
    expect(cell(2, 'cell:64:color')).to_contain_text('#F67A4D')
    cell(4, 'cell:64:color').click()
    q('[data-t-op=block]').click()
    q('#tk-stage').click()
    expect(cell(4, 'cell:64:color')).to_contain_text('Block')
    cell(5, 'cell:64:color').click()
    q('[data-t-op=release]').click()
    q('#tk-stage').click()
    expect(cell(5, 'cell:64:color')).to_contain_text('Release')
    q('[data-t-op=clear]').click()
    q('#tk-stage').click()
    expect(cell(5, 'cell:64:color')).to_contain_text('Q04')
    q('#tk-back').click()
    expect(cell(5, 'cell:64:color')).to_contain_text('Release')
    layout()
    q('#tk-save').click()
    expect(q('#dialog')).to_be_hidden()
    edited = download(page)
    first = edited['fixtures'][0]['id']
    matrix = edited['fixtures'][192]['id']
    row = edited['cues'][1]['tracking'][first]
    assert row['pan']['value'] == -37.25 and row['pan']['protected']
    assert row['tilt']['value'] == -14 and 'protected' not in row['tilt']
    assert row['zoom']['value'] == 15.5 and row['gobo']['value'] == 'dots'
    assert row['fixedGobo']['value'] == 'rivale-42:1' and row['fixedGobo']['protected']
    assert row['indexedGobo']['value'] == 'rivale-42:2@reverse33'
    assert row['prism2']['value'] == 'rivale-42:1@forward45'
    assert row['blade4b']['value'] == .23 and row['moduleturn']['value'] == -.25
    assert edited['cues'][2]['tracking'][first]['fixedGobo']['value'] is None
    assert edited['cues'][3]['tracking'][first]['fixedGobo']['value'] == 'rivale-42:0'
    assert edited['cues'][4]['tracking'][first]['fixedGobo']['value'] is None
    assert row['level']['value'] == .7 and 'color' not in row
    assert edited['cues'][2]['tracking'][first]['gobo']['value'] == 'petals'
    row = edited['cues'][1]['tracking'][matrix]
    assert {a: v['value'] for a, v in row.items()} == {
        'cell:63:color': '#9addfc', 'cell:64:level': .71, 'cell:64:color': '#f67a4d',
    }
    assert edited['cues'][2]['tracking'][matrix]['cell:64:level']['value'] is None
    assert edited['cues'][3]['tracking'][matrix]['cell:64:color']['kind'] == 'block'
    assert edited['cues'][4]['tracking'][matrix]['cell:64:color']['value'] is None
    q('#undo').click()
    original = download(page)['cues'][1]['tracking']
    assert matrix not in original and original[first]['pan']['value'] == 18
    q('#redo').click()
    page.reload(wait_until='domcontentloaded')
    expect(q('#tk-title')).to_contain_text('Q02')
    bank('beam')
    expect(cell(2, 'zoom')).to_contain_text('15.5°')
    expect(cell(2, 'gobo')).to_contain_text('Dots')
    bank('wheels')
    expect(cell(2, 'fixedGobo')).to_contain_text('Tunnel')
    expect(cell(4, 'fixedGobo')).to_contain_text('Open')
    q('#tk-find').fill('193')
    bank('emitters')
    q('#tk-written').select_option('63')
    expect(cell(2, 'cell:63:color')).to_contain_text('#9ADDFC')
    expect(cell(2, 'cell:63:level')).to_contain_text('Layers')
    page.keyboard.press('Escape')
    print('Tracking depth passed. Bounds, draft, restore, block, release, clear, undo, export, reload and mobile layouts.')


def rehearse_vl(page, base):
    """Exercise all selector banks on the first Vari-Lite in the touring rig."""
    q = page.locator
    page.goto(base.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=tracking&cue=3',
              wait_until='domcontentloaded')
    expect(q('#tk-title')).to_contain_text('Q03', timeout=20000)
    q('#tk-find').fill('97')
    expect(q('#tk-hardware')).to_contain_text('VL3600')
    q('[data-t-bank=wheels]').click()
    q('#tk-rotating').select_option('2')
    expect(q('[data-t-attr=secondGobo]')).to_contain_text('VLFX')
    slot = q('[data-t-slot="vl3600-54:3"]')
    slot.click()
    expect(q('#tk-direction')).to_have_value('home')
    expect(q('#tk-rate')).to_be_disabled()
    expect(slot).to_contain_text('DMX 68')
    q('#tk-direction').select_option('forward')
    expect(slot).to_contain_text('DMX 148')
    q('#tk-direction').select_option('stepreverse')
    q('#tk-rate').fill('38')
    expect(slot).to_contain_text('DMX 228')
    expect(q('#tk-impact')).to_contain_text('Step Reverse 38%')
    q('#tk-stage').click()
    q('[data-t-bank=prisms]').click()
    q('[data-t-attr=prism1]').click()
    q('[data-t-slot="vl3600-54:1"]').click()
    q('#tk-direction').select_option('index')
    q('#tk-rate').fill('0')
    expect(q('#tk-impact')).to_contain_text('Index 0%')
    for width in (320, 390, 1440):
        page.set_viewport_size({'width': width, 'height': 920})
        for selector in ('#dialog', '#tk-wheel', '#tk-spin', '#tk-editor'):
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (width, selector)
    q('#tk-save').click()
    show = download(page)
    row = show['cues'][2]['tracking'][show['fixtures'][96]['id']]
    assert row['prism1']['value'] == 'vl3600-54:1@index0', row
    assert row['secondGobo']['value'] == 'vl3600-54:3@stepreverse38', row
    print('VL3600 passed. Selector banks, VLFX, prism index zero, saved cues and mobile layouts.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5293/')
    base = parser.parse_args().base
    source = urlsplit(base)
    if source.scheme not in ('http', 'https') or source.hostname not in ('localhost', '127.0.0.1', '::1'):
        parser.error('Use a loopback server.')
    errors, writes = [], []

    def local_read(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
            route.abort()
        elif urlsplit(req.url)[:2] == source[:2]:
            route.continue_()
        else:
            route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            context = browser.new_context(viewport={'width': 1440, 'height': 920}, locale='en-US',
                                          service_workers='block', reduced_motion='reduce')
            context.route('**/*', local_read)
            # Consume sockets locally, including Vite's live reload channel.
            context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(e.stack))
            rehearse(page, base)
            rehearse_vl(page, base)
            assert not errors and not writes, (errors, writes)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
