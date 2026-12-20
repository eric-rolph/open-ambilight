"""Rehearse provenance and rescore protections in a muted, loopback-only browser. No live outputs."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_tracking_depth import download


def rehearse(page, base, out):
    q = page.locator
    page.set_viewport_size({'width':1440,'height':940})
    page.goto(base + '?show=desk&at=41', wait_until='domcontentloaded')
    q('[data-act=design]:visible').first.click()
    slider = q('[data-key="layer.level"]')
    slider.evaluate("""e => {
      e.value = .37;
      for (const name of ['input','change']) e.dispatchEvent(new Event(name,{bubbles:true}));
    }""")

    def sources():
        q('[data-act=programSources]:visible').first.click()
        expect(q('#pg-rows')).to_be_visible()

    sources()
    row = q('[data-attribute=level]')
    expect(row).to_contain_text('Operator')
    expect(row).to_contain_text('37%')
    expect(q('[data-pg=level]')).to_be_checked()
    idx = int(q('#pg-cue').input_value())
    layer = int(q('#pg-layer').input_value())
    for width in (320,390,768,1440):
        page.set_viewport_size({'width':width,'height':940})
        for sel in ('#dialog','#pg-table','#pg-rows','.pg-select'):
            assert q(sel).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(width,sel)
    if out:
        q('#dialog').screenshot(path=out/'programming-sources.png')
    q('[data-pg=level]').uncheck()
    q('#pg-stack').select_option('1')
    q('#pg-layer').select_option('0')
    q('[data-pg=level]').check()
    q('#pg-apply').click()
    after = download(page)
    assert 'level' in after['cues'][idx]['layers'][layer]['program']['released']
    assert 'level' in after['executors'][0]['steps'][0]['layers'][0]['program']['pinned']
    q('#undo').click()
    original = download(page)
    saved = original['cues'][idx]['layers'][layer]
    assert saved['program']['fields']['level']=='operator'
    assert 'level' not in saved['program'].get('released',[])
    q('[data-act=assist]:visible').first.click()
    q('#sa-lines').fill(f'cue {idx+1} layer {layer+1} level 62%')
    q('#sa-review').click()
    expect(q('#sa-error')).to_contain_text('Protected level')
    q('#sa-lines').fill('rescore prism')
    q('#sa-review').click()
    q('#sa-ack').check()
    expect(q('#sa-apply')).to_be_enabled()
    q('#sa-apply').click()
    if q('#sa-apply').is_visible():
        q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    result = download(page)
    keep = next(l for l in result['cues'][idx]['layers'] if l['id']==saved['id'])
    assert keep['level']==.37 and keep['program']['fields']['level']=='operator'
    assert any(l.get('program',{}).get('origin')=='assistant' for c in result['cues'] for l in c['layers'])
    q('[data-act=conduct]:visible').first.click()
    expect(q('#director-review summary')).to_contain_text('Review', timeout=30000)
    q('#director-review summary').click()
    if out:
        q('#director-review').screenshot(path=out/'regeneration-review.png')

    page.goto(base + '?show=nightfall&mix=showcase&paused=1&at=0', wait_until='domcontentloaded')
    q('[data-act=design]:visible').first.click(timeout=45000)
    sources()
    q('#pg-cue').select_option('0')
    q('#pg-layer').select_option('-1')
    expect(q('[data-attribute=twilight]')).to_contain_text('86%')
    expect(q('[data-attribute=wallMix]')).to_contain_text('IMAG camera 0%')
    expect(q('[data-attribute=projection]')).to_contain_text('Off')
    moves = q('[data-attribute=kinetic]')
    expect(moves).to_contain_text('4 targets · lift -0.35 m')
    before = q('[data-pg=kinetic]').is_checked()
    moves.locator('summary').click()
    expect(moves.locator('details[open] b')).to_have_count(4)
    assert q('[data-pg=kinetic]').is_checked() == before
    expect(q('#pg-apply')).to_be_disabled()
    for width in (320,1440):
        page.set_viewport_size({'width':width,'height':940})
        assert q('#pg-table').evaluate('e=>e.scrollWidth<=e.clientWidth+1'),width
    q('#pg-cue').select_option('11')
    expect(q('[data-attribute=projection]')).to_contain_text('Canopy · Tunnel ring · 8 projectors')
    q('#pg-cue').select_option('27')
    def inspect(name):
        option = q('#pg-layer option').filter(has_text=name)
        q('#pg-layer').select_option(option.get_attribute('value'))
    inspect('Release · outer')
    expect(q('[data-attribute=panSpin]')).to_contain_text('34%')
    expect(q('[data-attribute=tiltSpin]')).to_contain_text('14%')
    inspect('Spectrum pulse · pixel rails')
    expect(q('[data-attribute=strobe]')).to_contain_text('Pulse · 12 Hz · width 42% · tube 100%')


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
            print('Programming sources passed. Authorship, cue and playback protections, undo, assistant review, rescore and Director.')
        finally:
            browser.close()
