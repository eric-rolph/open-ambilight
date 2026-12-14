"""Exercise the Director with synthetic media in Chrome. No connected devices."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def run(p, root, output):
    errors, unexpected = [], []
    p.on('pageerror', lambda err: errors.append(str(err)))
    p.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    p.on('dialog', lambda d: d.accept())
    p.on('request', lambda r: unexpected.append(r.url) if r.method != 'GET' or (
        r.url.startswith('http') and not r.url.startswith(base)) else None)
    p.set_default_timeout(8500)
    p.goto(base + 'walls.html')
    q = p.locator

    def number(id_, value):
        p.fill('#'+id_, str(value))
        p.locator('#'+id_).press('Tab')

    def save(selector, path):
        with p.expect_download() as download:
            p.click(selector)
        download.value.save_as(path)

    def seek(t):
        q('#seek').fill(str(t))
        p.wait_for_function("v=>Math.abs(Number(document.querySelector('#seek').value)-v)<.02", arg=t)
        p.wait_for_timeout(100)

    expect(q('#decisions button')).to_have_count(9)
    p.click('#pin')
    p.select_option('#pacing', 'fast')
    p.select_option('#brief', 'club')
    p.click('#draft')
    n = q('#decisions button').count()
    assert n > 12, n
    expect(q('#pin')).to_have_attribute('aria-pressed', 'true')
    expect(q('#retry')).to_be_disabled()
    seek(34)
    p.click('#oldVersion')
    expect(q('#decisions button')).to_have_count(9)
    expect(q('#seek')).to_have_value('34')
    p.click('#newVersion')
    expect(q('#decisions button')).to_have_count(n)
    expect(q('#seek')).to_have_value('34')
    p.click('#stage')
    seek(31)
    p.wait_for_timeout(500)
    p.screenshot(path=output/'Nightfall-director.png')
    json_file, edl_file = output/'Nightfall-club.walls.json', output/'Nightfall-club.edl'
    save('#save', json_file)
    save('#edl', edl_file)
    data = json.loads(json_file.read_text(encoding='utf-8'))
    assert len(data['scenes']) == n and data['scenes'][0]['pinned']
    assert edl_file.read_text().count('  V  C') == n
    p.click('#feed')
    q('#score').set_input_files(edl_file)
    expect(q('#marks i')).to_have_count(0)
    expect(q('#draft')).to_be_disabled()
    q('#score').set_input_files(json_file)
    expect(q('#draft')).to_be_enabled()
    p.click('#retry')
    expect(q('#compare')).to_be_visible()
    p.click('#undo')
    p.click('#redo')
    p.click('#home')
    p.click('#live')
    p.click('#go')
    expect(q('#cueName')).to_contain_text('02')
    seek(89)
    expect(q('#cueName')).to_contain_text('02')
    p.click('#script')
    assert '02 ·' not in q('#cueName').inner_text()
    p.reload()
    seek(6)
    p.click('#record')
    p.click('#go')
    expect(q('#cueTotal')).to_have_text('10')
    seek(7)
    p.click('#go')
    expect(q('#cueTotal')).to_have_text('11')
    p.click('#script')
    p.click('#undo')
    expect(q('#cueTotal')).to_have_text('10')
    p.click('#redo')
    expect(q('#cueTotal')).to_have_text('11')
    seek(80)
    p.click('#split')
    expect(q('#cueTotal')).to_have_text('12')
    number('start', 78)
    expect(q('#start')).to_have_value('78')
    p.select_option('#laser', 'tunnel')
    expect(q('#laser')).to_have_value('tunnel')
    p.click('#removeCue')
    expect(q('#cueTotal')).to_have_text('11')
    p.reload()
    movie=root/'synthetic.mp4'
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=size=480x240:rate=30',
                    '-t','9','-c:v','libx264','-g','30','-preset','ultrafast',str(movie)],check=True)
    p.click('#sourcesTab')
    q('#file').set_input_files(movie)
    expect(q('#clips button')).to_have_count(1)
    p.click('#directTab')
    p.check('#useMedia')
    p.click('#draft')
    save('#save',root/'edit.json')
    raw=(root/'edit.json').read_text(encoding='utf-8')
    assert 'synthetic' not in raw and 'blob:' not in raw
    cues=json.loads(raw)['scenes']
    assert any(c.get('slot')==1 for c in cues)
    seek(0)
    p.select_option('#route','1')
    number('inPoint', 2)
    seek(1.75)
    expect(q('#mix')).to_be_enabled()
    p.wait_for_function("Math.abs(document.querySelector('#monitor video').currentTime-3.75)<.15")
    save('#save',root/'edit.json')
    q('#score').set_input_files(root/'edit.json')
    expect(q('#mix')).to_be_disabled()
    expect(q('#route')).to_have_value('offline')
    q('#file').set_input_files(movie)
    expect(q('#clips button')).to_have_count(1)
    expect(q('#mix')).to_be_disabled()
    p.select_option('#route','1')
    expect(q('#mix')).to_be_enabled()
    p.click('#sourcesTab')
    p.click('#stopAll')
    p.click('#directTab')
    track=root/'test.wav'
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','sine=f=150:d=36',
                    '-af','tremolo=f=2:d=1',str(track)],check=True)
    q('#audioFile').set_input_files(track)
    expect(q('#trackName')).to_have_text('test.wav',timeout=15000)
    expect(q('#analysis')).to_have_text('Band analysis')
    assert abs(float(q('#seek').get_attribute('max'))-36)<.1
    p.click('#stage')
    p.click('#play')
    p.wait_for_function("Number(document.querySelector('#seek').value) > .4")
    p.click('#play')
    save('#save',root/'custom.json')
    assert 'test.wav' not in (root/'custom.json').read_text()
    q('#score').set_input_files(json_file)
    expect(q('#status')).to_contain_text('matching song')
    q('#score').set_input_files(root/'custom.json')
    expect(q('#status')).to_contain_text('Score opened')
    p.click('#nightfall')
    expect(q('#trackName')).to_have_text('Nightfall')
    for width in [320,375,768,801,940,1280]:
        p.set_viewport_size({'width':width,'height':820})
        assert p.evaluate('document.body.scrollWidth<=innerWidth'), width
    p.set_viewport_size({'width':1440,'height':930})
    p.goto(base+'walls.html?cut=club&view=stage&at=31')
    expect(q('#cueTotal')).to_have_text(str(n))
    p.select_option('#zoom','8')
    p.wait_for_function("document.querySelector('#rolling').scrollLeft>0")
    p.click('#rename')
    p.fill('#editName','Prism')
    q('#editName').press('Enter')
    expect(q('#cueName')).to_contain_text('Prism')
    p.click('#undo')
    expect(q('#cueName')).to_contain_text('Open water')
    p.goto(base+'?show=nightfall&cut=club&at=31')
    p.click('[data-act=graphics]')
    expect(q('#wall-summary')).to_contain_text('Club · '+str(n))
    p.wait_for_timeout(350)
    p.screenshot(path=output/'Nightfall-studio-club.png')
    p.click('#wall-clear')
    q('#wall-file').set_input_files(edl_file)
    expect(q('#wall-summary')).to_contain_text('EDL · '+str(n))
    q('#wall-file').set_input_files(json_file)
    expect(q('#wall-summary')).to_contain_text('Wall score · '+str(n))
    p.click('#wall-clear')
    expect(q('#wall-summary')).to_contain_text('Preview a Nightfall')
    expect(q('#wall-clear')).to_have_attribute('aria-pressed','true')
    p.click('#wall-scenic')
    expect(q('#wall-summary')).to_contain_text('Scenery · 9')
    expect(q('#wall-scenic')).to_have_attribute('aria-pressed','true')
    assert q('#render-options').evaluate('e => e.scrollWidth <= e.clientWidth')
    p.click('#wall-club')
    expect(q('#wall-summary')).to_contain_text('Club · '+str(n))
    assert not errors, errors
    assert not unexpected, unexpected
    print(f'{n} shots. A/B, pins, EDL, live GO, successive takes, undo, relinking, source seek, new music, 3D and privacy passed.')


base=(sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:5191/').rstrip('/')+'/'
with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    page=browser.new_page(viewport={'width':1440,'height':930})
    run(page,Path(temp),Path(sys.argv[2]) if len(sys.argv)>2 else Path(temp))
    browser.close()
