"""Exercise the previous Nightfall edition in fresh, output-free browser contexts."""
import sys
from playwright.sync_api import sync_playwright, expect

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5266/').rstrip('/') + '/'
KEY = 'open-ambilight-studio-6'
DEMO = '?show=nightfall&mix=showcase'


def read_show(page):
    with page.expect_download() as saved:
        page.keyboard.press("Control+s")
    return saved.value.path().read_bytes()


def exercise(browser, path, key):
    page = browser.new_page(service_workers='block', reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route_web_socket('**/*', lambda ws: errors.append(ws.url))
    page.route('**/*', lambda r: r.continue_() if r.request.method == 'GET' and
               r.request.url.startswith(BASE) and '/api/' not in r.request.url else r.abort())
    page.set_default_timeout(30000)
    master = page.locator('[data-key="master"]')
    jump = page.locator('#camera [data-act="switchHome:edition"]')

    def change(level):
        master.evaluate("""(el,v)=>{el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}))}""", level)

    def load():
        page.goto(BASE + path, wait_until='domcontentloaded')
        expect(page.locator('#status')).to_contain_text('400 fixtures', timeout=30000)

    load()
    original = read_show(page)
    change(0.43)
    # Use the app's actual pooled fixture autosave. The older show has a custom patch label
    # and a human pin, neither of which sets an operator field on a cue.
    saved = page.evaluate("""k=>{
      const show = JSON.parse(localStorage[k]);
      delete show.wallSurfaces;
      for(const cue of show.cues) {
        delete cue.wallMix;
        delete cue.kinetic;
        delete cue.projection;
        delete cue.twilight;
      }
      show.set = show.set.filter(p=>!p.id.startsWith('showcase-'));
      show.fixtures[0].name='Operator special';
      show.cues[6].program={origin:'template', pinned:['fade']};
      const raw=JSON.stringify(show);
      localStorage.removeItem(k+'-headline-slot');
      localStorage[k]=raw;
      localStorage[k+'-running-order']='keep this set';
      return raw;
    }""", key)
    load()
    assert page.evaluate("k=>localStorage.getItem(k)", key) == saved, "Startup erased the earlier show"
    assert read_show(page) == original
    expect(jump).to_have_text('Resume saved show')
    change(0.67)
    revised = read_show(page)
    assert page.evaluate("k=>localStorage.getItem(k)", key) == saved
    jump.click()
    expect(master).to_have_value('0.43')
    restored = read_show(page)
    assert b'Operator special' in restored and b'"pinned":["fade"]' in restored
    expect(jump).to_have_text('Back to Showcase')
    change(0.56)
    revised_old = read_show(page)
    page.reload(wait_until='domcontentloaded')
    expect(master).to_have_value('0.56')
    assert read_show(page) == revised_old
    page.locator('button.project').first.click()
    page.locator('#dialog [data-act="switchHome:edition"]').click()
    expect(master).to_have_value('0.67')
    assert read_show(page) == revised
    assert page.evaluate("k=>localStorage.getItem(k+'-running-order')", key) == 'keep this set'
    assert not errors, errors
    print('PASS', key, 'original and new edits, separate reloads, pin, rig label and running order')
    page.close()


if __name__ == '__main__':
    if not __debug__ or not (BASE.startswith('http://127.0.0.1:') or BASE == 'https://eric-rolph.github.io/open-ambilight/'):
        raise SystemExit('Use a loopback build or the official Pages site.')
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            exercise(br, '', KEY)
            exercise(br, DEMO, KEY + '-nightfall-extended-showcase')
        finally:
            br.close()
