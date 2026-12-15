"""Rehearse virtual vector design against Nightfall in an isolated muted browser."""
import argparse
import json

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
args = parser.parse_args()


def downloaded(page, button):
    with page.expect_download() as download:
        button.click()
    return json.loads(download.value.path().read_text(encoding='utf-8-sig'))


def saved(page):
    q = page.locator
    q('button.project').click()
    data = downloaded(page, q('#dialog [data-act=save]'))
    page.keyboard.press('Escape')
    return data


def test(page):
    errors, posts = [], []
    q = page.locator
    page.on('pageerror', lambda e: errors.append(e.stack))
    page.on('request', lambda r: posts.append(r.url) if r.method == 'POST' else None)
    page.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
    page.set_default_timeout(12000)
    # Observe the actual artwork buffer on the stage renderer without changing its values.
    page.add_init_script("""
        window.artUploads=[];
        const gl=WebGL2RenderingContext.prototype;
        const getter=gl.getUniformLocation, send=gl.uniform2fv, locations=new Set();
        gl.getUniformLocation=function(p,name) {
            const loc=getter.call(this,p,name);
            if(name.startsWith('uArt')) locations.add(loc);
            return loc;
        };
        gl.uniform2fv=function(location,...args) {
            if(locations.has(location)) window.artUploads.push(args[2]);
            return send.call(this,location,...args);
        };
    """)
    page.goto(args.base.rstrip('/')+'/?show=projection&at=24', wait_until='domcontentloaded', timeout=30000)
    expect(q('#pj-draw')).to_be_visible(timeout=20000)

    def action(key):
        q(f'[data-pj="{key}"]').click()

    def move_handle(dx, dy):
        start = q('#pj-draw [data-handle="0"] circle').first.bounding_box()
        x, y = start['x'] + start['width']/2, start['y'] + start['height']/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+dx, y+dy, steps=6)
        page.mouse.up()

    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        for selector in ('#dialog', '#pj', '.pj-right', '.pj-left', '#pj-tabs'):
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (selector, width)

    first = q('[data-num=x]')
    before = first.input_value()
    move_handle(32, -17)
    assert float(first.input_value()) > float(before)
    action('undo')
    expect(first).to_have_value(before)
    action('add')
    action('preset-wings')
    q('#pj-name').fill('Wing <B>')
    q('#pj-name').blur()
    action('tab-art')
    action('preset-star')
    expect(q('[data-handle]')).to_have_count(10)
    move_handle(12, 18)
    action('tab-path')
    q('[data-num=beats]').fill('8')
    q('[data-num=beats]').blur()
    action('play')
    page.wait_for_function("Number(document.querySelector('#pj-time').value)>0")
    action('play')
    action('tab-zones')
    action('add')
    q('#pj-name').fill('Review point')
    q('#pj-name').blur()
    # A box encompassing the projectors must flag an overlap.
    for key, value in (('x', '0'), ('y', '0'), ('z', '0'), ('w', '34'), ('h', '14'), ('d', '20')):
        item = q(f'[data-num="{key}"]')
        item.fill(value)
        item.blur()
    expect(q('#pj-risk')).to_contain_text('potential overlaps')
    expect(q('[data-overlap="source"]')).to_have_count(3)
    expect(q('[data-overlap="zone"]').first).to_be_visible()
    q('[data-clip="1"]').uncheck()
    handoff = downloaded(page, q('[data-pj=export]'))
    assert any(c['area'] == 'Review point' for c in handoff['conflicts'])
    assert len(handoff['design']['projectors']) == 3
    assert handoff['design']['beats'] == 8
    assert handoff['design']['art'][0]['y'] > 0
    assert handoff['design']['projectors'][2]['name'] == 'Wing <B>'
    action('tab-art')
    action('preset-wave')
    q('#pj-file').set_input_files({'name': 'design.json', 'mimeType': 'application/json',
                                    'buffer': json.dumps(handoff).encode()})
    expect(q('[data-handle]')).to_have_count(10)
    action('apply')
    expect(q('#dialog')).to_be_hidden()
    expect(q('#stage-gpu')).to_be_visible()
    page.wait_for_function('window.artUploads.includes(20)')
    assert q('#stage-gpu').evaluate("canvas=>canvas.getContext('webgl2').getError()") == 0
    actual = saved(page)
    assert actual['projection'] == handoff['design']
    assert len(actual['effects']) > len(handoff['clips'])
    q('#undo').click()
    assert 'projection' not in saved(page)
    q('#redo').click()
    assert saved(page)['projection'] == handoff['design']
    page.reload(wait_until='domcontentloaded')
    expect(q('#pj-selected option')).to_have_count(3)
    assert not posts and not errors, (posts, errors)
    print('Projection passed. Four layouts, drag, animation, zones, clip selection, review JSON, '
          'WebGL artwork, saved project, undo, redo and reload.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True,
                                  args=['--mute-audio', '--enable-unsafe-swiftshader'])
    try:
        test(browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce',
                              service_workers='block', locale='en-US'))
    finally:
        browser.close()
