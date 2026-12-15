"""Exercise Signals with a synthetic controller and optional private OSC loopback.

python scripts/smoke_signals.py                 # local build on isolated loopback ports
python scripts/smoke_signals.py https://eric-rolph.github.io/open-ambilight/
"""
import json
from contextlib import contextmanager, ExitStack
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
import socket
import sys
from threading import Thread

from playwright.sync_api import expect, sync_playwright
from show_control import ShowControlServer, Control
from show_protocols import encode_osc
from studio_assets import StudioAssets

ROOT = Path(__file__).resolve().parents[1]
LOCAL = 'http://127.0.0.1:5191/'
MOCK = """
const port = Object.assign(new EventTarget(), {id:'virtual', name:'Test keyboard', state:'connected'});
window.signalEvent = (...bytes) => port.dispatchEvent(Object.assign(new Event('midimessage'), {data:Uint8Array.from(bytes)}));
window.asked = 0;
Object.defineProperty(navigator, 'requestMIDIAccess', {value:async () => {
  window.asked++;
  return Object.assign(new EventTarget(), {inputs:new Map([[port.id,port]])});
}});
"""


class Assets(StudioAssets):
    def log_message(self, *args):
        pass


@contextmanager
def servers():
    with ExitStack() as stack:
        static = stack.enter_context(ThreadingHTTPServer(
            ('127.0.0.1', 5191), partial(Assets, directory=str(ROOT/'dist'))))
        control = Control()
        monitor = stack.enter_context(ShowControlServer(control))
        control.osc.start(0)
        for server in (monitor, static):
            Thread(target=server.serve_forever, daemon=True).start()
            stack.callback(server.shutdown)
        yield control


def exercise(p, base, wall, control):
    q = p.locator
    url = 'walls.html?panel=signals&at=42' if wall else '?show=nightfall&mix=redrocks&panel=signals&at=42'
    p.goto(base+url, wait_until='domcontentloaded')
    pad = q('#sig-pad')
    expect(pad).to_be_visible(timeout=18000)
    assert not p.evaluate("asked")
    pad.focus()
    p.keyboard.down('Space')
    expect(q('#sig-raw')).to_have_text('Input 50%')
    p.keyboard.press('ArrowRight')
    expect(q('#sig-raw')).to_have_text('Input 55%')
    p.keyboard.up('Space')
    expect(q('#sig-out')).to_have_text('Base look')
    q('#sig-add').click()
    q('#sig-shape').select_option('pulse')
    q('#sig-target').select_option('detail' if wall else 'hue')
    if not wall:
        q('#sig-zone').select_option('truss')
    q('#sig-hold').fill('300')
    q('#sig-hold').press('Tab')
    expect(q('#sig-cooldown')).to_be_focused()
    expect(q('#sig-hold')).to_have_value('300')
    q('#sig-undo').click()
    expect(q('#sig-hold')).to_have_value('180')
    q('#sig-redo').click()
    expect(q('#sig-hold')).to_have_value('300')
    with p.expect_download() as d:
        q('#sig-save').click()
    saved = json.loads(d.value.path().read_text())
    assert len(saved['lanes']) == 3 and saved['lanes'][-1]['hold'] == 300
    q('#sig-preset').select_option('2')
    expect(q('#sig-pad')).to_be_hidden()
    q('#sig-midi').click()
    expect(q('#sig-port')).to_have_value('virtual')
    q('#sig-learn').click()
    p.evaluate('signalEvent(0xb2, 33, 110)')
    expect(q('#sig-channel')).to_have_value('3')
    expect(q('#sig-number')).to_have_value('33')
    expect(q('#sig-raw')).to_have_text('Input 87%')
    q('#sig-midi').click()
    expect(q('#sig-out')).to_have_text('Base look')
    q('#sig-file').set_input_files(dict(name='routes.json', mimeType='application/json', buffer=json.dumps(saved).encode()))
    expect(q('#sig-bypass')).to_have_text('Resume')
    expect(q('#sig-list > div')).to_have_count(3)
    q('#sig-close').click()
    q('#signalsTab' if wall else '#right [data-act=signals]').click()
    expect(q('#sig-bypass')).to_have_text('Resume')
    q('#sig-bypass').click()
    saved['lanes'][0]['target'] = 'blackout'
    q('#sig-file').set_input_files(dict(name='bad.json', mimeType='application/json', buffer=json.dumps(saved).encode()))
    expect(q('#sig-status')).to_contain_text('Check the settings')
    expect(q('#sig-target')).to_have_value('hue')
    q('#sig-preset').select_option('3')
    if control:
        q('#sig-osc').click()
        expect(q('#sig-oscState')).to_have_text('Waiting for OSC level')
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
            for _ in range(5):
                sock.sendto(encode_osc('/open-ambilight/preview/level','f',[0.75]), ('127.0.0.1',control.osc.port))
                p.wait_for_timeout(85)
        expect(q('#sig-raw')).to_have_text('Input 75%')
        expect(q('#sig-raw')).to_have_text('No input')
        expect(q('#sig-out')).to_have_text('Base look')
        assert control.osc.status()['rejected'] == 0
    else:
        expect(q('#sig-osc')).to_be_disabled()
    q('#sig-close').click()
    expect(q('.sig')).to_have_count(0)
    q('#signalsTab' if wall else '#right [data-act=signals]').click()
    expect(q('#sig-preset')).to_have_value('3')
    expect(q('#sig-osc')).to_have_text('Preview OSC')
    assert p.evaluate('asked') == 1
    for w,h in [(1024,768),(390,850),(320,680)]:
        p.set_viewport_size(dict(width=w,height=h))
        if not wall and w<=860 and not q('.sig').is_visible():
            q('#mobile [data-act=right]').click()
        expect(q('.sig')).to_be_visible()
        assert q('.sig').evaluate('(e)=> e.scrollWidth<=e.clientWidth+1 && e.parentElement.scrollWidth<=e.parentElement.clientWidth+1')
    print('PASS', 'Wall Studio' if wall else 'Studio', 'pad, editor, undo, MIDI learn, route files, OSC, disposal and mobile')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Assertions required')
    with ExitStack() as stack:
        local = len(sys.argv)==1
        c = stack.enter_context(servers()) if local else None
        url = LOCAL if local else sys.argv[1].rstrip('/')+'/'
        pw = stack.enter_context(sync_playwright())
        browser = stack.enter_context(pw.chromium.launch(channel='chrome',args=['--mute-audio']))
        for wall in (True, False):
            page = browser.new_page(viewport=dict(width=1440,height=960),service_workers='block',reduced_motion='reduce')
            page.add_init_script(MOCK)
            page.set_default_timeout(6000)
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:errors.append(r.url) if r.method=='POST' or (not local and '127.0.0.1:' in r.url) else None)
            page.route('https://static.cloudflareinsights.com/**',lambda route:route.abort())
            exercise(page,url,wall,c)
            assert not errors, errors
            page.close()
