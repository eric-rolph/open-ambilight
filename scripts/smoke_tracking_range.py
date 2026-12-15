"""Program range edits in a muted, loopback-only browser. No live outputs."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_tracking_depth import download


def rehearse(page, base, out):
    q = page.locator
    page.goto(base + '?show=tracking&cue=2', wait_until='domcontentloaded')
    expect(q('#tk-title')).to_contain_text('Q02', timeout=30000)
    q('[data-t-bank=position]').click()
    q('#tk-multi').check()
    q('#tk-units').fill('1-193')
    expect(q('#tk-stage')).to_be_disabled()
    expect(q('#tk-save')).to_be_disabled()
    q('#tk-degrees').fill('-30')
    q('#tk-end').fill('30')
    expect(q('#tk-impact')).to_contain_text('Fixture 193')
    expect(q('#tk-save')).to_be_disabled()
    q('#tk-units').fill('1-7')
    q('[data-t-op=only]').click()
    expect(q('#tk-impact')).to_contain_text('7 of 7 changed')
    expect(q('#tk-impact')).to_contain_text('6 restored at Q03')
    expect(q('#tk-impact')).to_contain_text('F4 0°')
    q('#tk-stage').click()
    expect(q('#tk-multi')).not_to_be_checked()
    q('#tk-find').fill('4')
    expect(q('[data-t-index="1"] [data-t-lane="pan"]')).to_contain_text('0°')
    q('#tk-find').fill('193')
    q('[data-t-bank=light]').click()
    q('#tk-percent').fill('80')
    q('#tk-stage').click()
    q('[data-t-bank=emitters]').click()
    expect(q('#tk-origin')).to_contain_text('Fixture 80% from Q02')
    expect(q('#tk-percent')).to_have_value('80')
    q('#tk-multi').check()
    q('#tk-units').fill('193-194')
    q('#tk-numbers').fill('4-1')
    q('#tk-percent').fill('10')
    q('#tk-end').fill('80')
    q('[data-t-op=only]').click()
    expect(q('#tk-impact')).to_contain_text('8 of 8 changed')
    for width in (320,390,768,1440):
        page.set_viewport_size({'width': width, 'height': 950})
        for selector in ('#dialog','#tk-table','#tk-editor','#tk-selection','.tk-foot'):
            assert q(selector).evaluate('el=>el.scrollWidth<=el.clientWidth+1'), (width, selector)
    if out:
        q('#dialog').screenshot(path=out / 'emitter-range.png')
    q('#tk-stage').click()
    expect(q('[data-t-index="2"] [data-t-lane="cell:1:level"]')).to_contain_text('Fixture 80%')
    q('#tk-save').click()
    show = download(page)
    def row(i, n):
        return show['cues'][i-1]['tracking'][show['fixtures'][n-1]['id']]
    assert [row(2,n)['pan']['value'] for n in range(1,8)] == [-30,-20,-10,0,10,20,30]
    assert row(3,1)['pan']['value'] == 36
    assert all(row(3,n)['pan']['value'] is None for n in range(2,8))
    assert [row(2,n)[f'cell:{i}:level']['value'] for n in (193,194)
            for i in (4,3,2,1)] == [0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8]
    q('#undo').click()
    old = download(page)
    assert old['fixtures'][192]['id'] not in old['cues'][1]['tracking']
    assert old['cues'][1]['tracking'][old['fixtures'][0]['id']]['pan']['value'] == 18

    page.goto(base + '?show=desk&at=41', wait_until='domcontentloaded')
    q('[data-slot="1"] [data-pb="tracking"]').click()
    q('#pt-edit').click()
    expect(q('#tk-title')).to_contain_text('S01')
    q('[data-t-bank=position]').click()
    q('#tk-multi').check()
    q('#tk-units').fill('3-1')
    q('#tk-degrees').fill('-15')
    q('#tk-end').fill('15')
    expect(q('#tk-impact')).to_contain_text('3 of 3 changed')
    q('#tk-save').click()
    show = download(page)
    steps = next(x['steps'] for x in show['executors'] if x['slot'] == 1)
    assert [steps[0]['tracking'][f['id']]['pan']['value'] for f in show['fixtures'][:3]] == [15,0,-15]
    assert not any(c.get('tracking') for c in show['cues'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    origin = urlsplit(args.base)
    if origin.scheme not in ('http','https') or origin.hostname not in ('localhost','127.0.0.1','::1'):
        parser.error('Use a loopback server.')
    errors = []
    def route(r):
        if r.request.method not in ('GET','HEAD'):
            errors.append(r.request.method)
            r.abort()
        elif urlsplit(r.request.url)[:2] == origin[:2]:
            r.continue_()
        else:
            r.abort()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        context = browser.new_context(service_workers='block', reduced_motion='reduce')
        context.route('**/*', route)
        context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
        page = context.new_page()
        page.on('pageerror',lambda e: errors.append(e.stack))
        page.set_default_timeout(10000)
        try:
            rehearse(page,args.base.rstrip('/')+'/',args.out)
            assert not errors, errors
            print('Ranges passed on cues and playback steps. Hardware limits, restores, cell fallback, undo and mobile widths.')
        finally:
            browser.close()
