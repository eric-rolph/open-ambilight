"""Exercise Wall Studio in Chrome with synthetic local media and no equipment."""
import io
import json
import sys
import tempfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/').rstrip('/') + '/'
# Make both sources inside the browser, using the same file input as a user.
generate = """async video => {
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    c.width=800; c.height=400;
    ctx.fillStyle='#00ef20'; ctx.fillRect(0,0,800,200);
    ctx.fillStyle='#0405ee'; ctx.fillRect(0,200,800,200);
    let blob;
    if (video) {
        const stream = c.captureStream(30);
        const recorder = new MediaRecorder(stream, {mimeType:'video/webm'});
        const data = [];
        recorder.ondataavailable = e => data.push(e.data);
        const done = new Promise(resolve => recorder.onstop = resolve);
        recorder.start();
        for (let i=0;i<18;i++) {
            ctx.fillStyle='#00ef20'; ctx.fillRect(i,0,1,1);
            await new Promise(resolve => setTimeout(resolve,35));
        }
        recorder.stop();
        await done;
        stream.getTracks().forEach(t => t.stop());
        blob = new Blob(data,{type:'video/webm'});
    } else blob = await new Promise(resolve => c.toBlob(resolve));
    const input = document.querySelector('#file'), transfer = new DataTransfer();
    transfer.items.add(new File([blob],video?'test.webm':'test.png',{type:blob.type}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
}"""


def run(page):
    faults, unexpected = [], []
    # Keep the production analytics module inert in this offline media test.
    # Only its stubbed GET is allowed. All uploads and remote clips still fail.
    analytics = 'https://static.cloudflareinsights.com/beacon.min.js'
    page.route(analytics, lambda route: route.fulfill(content_type='application/javascript', body=''))
    page.on('pageerror', lambda e: faults.append(str(e)))
    page.on('console', lambda e: faults.append(e.text) if e.type in ('error', 'warning') else None)
    page.on('request', lambda r: unexpected.append(r.url) if r.method != 'GET' or (
        r.url.startswith('http') and not r.url.startswith(base) and r.url != analytics) else None)
    page.set_default_timeout(8000)
    page.goto(base + 'walls.html?view=rig&at=32.5')
    q = page.locator
    expect(q('#stage-gpu')).to_be_visible()
    expect(q('#work')).to_have_attribute('aria-pressed', 'true')
    expect(q('#heading')).to_contain_text('Open water')
    expect(q('#clock')).to_have_text('0:32.5')
    expect(q('#play')).to_have_attribute('aria-label', 'Play')
    page.click('#work')
    for i in range(5):
        page.select_option('#seat', index=i)
    page.check('#mesh')
    page.click('#feed')
    # Splitting the opening shot moves the fourth shot to fifth place.
    # It must still hit on the beat, with its pin, and Rise must still dip.
    page.click('#directTab')
    q('#scenes button').nth(3).click()
    expect(q('#transition')).to_have_value('hit')
    page.click('#pin')
    q('#seek').fill('6')
    expect(q('#cueName')).to_contain_text('Dusk')
    page.click('#split')
    expect(q('#scenes button')).to_have_count(10)
    q('#scenes button').nth(2).click()
    expect(q('#transition')).to_have_value('dip')
    q('#scenes button').nth(4).click()
    expect(q('#cueName')).to_contain_text('Ultraviolet')
    expect(q('#transition')).to_have_value('hit')
    expect(q('#pin')).to_have_attribute('aria-pressed', 'true')
    expect(q('#split')).to_be_disabled()
    page.click('#undo')
    page.click('#undo')
    expect(q('#scenes button')).to_have_count(9)
    expect(q('#pin')).to_have_attribute('aria-pressed', 'false')
    for i in range(9):
        q('#scenes button').nth(i).click()
        expect(q('#heading')).to_contain_text(f'{i+1:02} ·')
        assert int(q('#gain').input_value()) > 0
    page.click('#home')
    expect(q('#heading')).to_contain_text('Dusk')
    page.click('#looksTab')
    for bank in ['#scenicBank', '#graphicsBank']:
        page.click(bank)
        tiles = q('#looks button:visible')
        n = 6 if bank == '#scenicBank' else 10
        expect(tiles).to_have_count(n)
        for i in range(n):
            tiles.nth(i).click()
            expect(tiles.nth(i)).to_have_attribute('aria-pressed', 'true')

    def sample():
        page.wait_for_timeout(210)
        img = Image.open(io.BytesIO(q('#video').screenshot())).convert('RGB')
        x, y = img.width // 2, img.height // 3
        return img.getpixel((x, y)), img.getpixel((x, img.height - y))

    page.click('#flashTab')
    assert q('#marks i').count() >= 10
    page.click('#flashStatus')
    expect(q('#marks i')).to_have_count(0)
    page.click('#flashStatus')
    count = q('#marks i').count()
    q('#seek').fill('6')
    page.click('#insertHit')
    expect(q('#marks i')).to_have_count(count+1)
    page.click('#deleteHit')
    expect(q('#marks i')).to_have_count(count)
    page.click('#nextHit')
    expect(q('#heading')).to_contain_text('Open water')
    expect(q('#clock')).to_have_text('0:30.2')
    expect(q('#hitList button').first).to_contain_text('Strobe bars')
    q('#patterns button').nth(2).click()
    q('#power').fill('48')
    page.click('#home')
    page.click('#sourcesTab')
    for movie in (False, True):
        page.evaluate(generate, movie)
        expect(q('#clips [aria-pressed=true] span')).to_have_text('test.webm' if movie else 'test.png')
        if movie:
            expect(q('#onair')).to_contain_text('test.png')
            page.select_option('#snap', value='4')
            page.click('#take')
            expect(q('#scheduled')).to_be_visible()
            page.click('#home')
            expect(q('#scheduled')).to_be_hidden()
            page.select_option('#snap', value='1')
            page.click('#take')
            page.click('#play')
            expect(q('#onair')).to_contain_text('test.webm')
            page.click('#play')
        else:
            expect(q('#mix')).to_be_disabled()
            page.click('#take')
        q('#mix').fill('100')
        a, b = sample()
        assert a[1] > 190 and b[2] > 190 and a[2] < 80 and b[1] < 80, (a, b)
        page.click('#black')
        assert sample() == ((0, 0, 0),) * 2
        page.click('#black')
        page.click('#stage')
        page.click('#play')
        page.wait_for_function("Number(document.querySelector('#seek').value) > .35")
        page.click('#play')
        expect(q('#stage-gpu')).to_be_visible()
        page.click('#feed')
        page.click('#home')
    q('#file').set_input_files(dict(name='bad.dat', mimeType='text/plain', buffer=b'invalid'))
    expect(q('#status')).to_contain_text('Cannot open')
    expect(q('#onair')).to_contain_text('test.webm')
    page.select_option('#composite',index=2)
    page.select_option('#fit', index=2)
    page.click('#looksTab')
    q('#amount').fill('23')
    page.select_option('#mask', index=2)
    with page.expect_download() as result:
        page.click('#save')
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / 'test.json'
        result.value.save_as(path)
        data = json.loads(path.read_text(encoding='utf-8'))
        assert 'test.webm' not in str(data) and data['scenes'][0]['amount'] == 23
        assert data['blend']==2 and data['fit']==2 and data['scenes'][2]['power']==48
        page.click('#reset')

        def replace_pinned(dialog):
            if dialog.type == 'confirm' and dialog.message == 'Replace this score including its pinned cues?':
                dialog.accept()
            else:
                faults.append('Unexpected dialog: ' + dialog.message)
                dialog.dismiss()

        page.once('dialog', replace_pinned)
        q('#score').set_input_files(path)
        expect(q('#amount')).to_have_value('23')
        expect(q('#mix')).to_be_disabled()
        assert page.eval_on_selector('#mask', 's => s.selectedIndex') == 2
        path.write_text('{}', encoding='utf-8')
        q('#score').set_input_files(path)
        expect(q('#status')).to_contain_text('Choose a Nightfall')
        expect(q('#amount')).to_have_value('23')
    page.click('#sourcesTab')
    expect(q('#clips button')).to_have_count(0)
    page.emulate_media(reduced_motion='reduce')
    expect(q('#flashStatus')).to_have_attribute('aria-pressed','false')
    for width in (375, 768, 1080):
        page.set_viewport_size({'width': width, 'height': 800})
        assert page.evaluate('document.body.scrollWidth <= innerWidth'), width
    assert not faults, faults
    assert not unexpected, unexpected
    print('Passed 3D inspection, nine sections, pinned transitions over split and undo, sixteen looks, flash cues, beat takes, cancelled bar takes, fallback, image and video orientation, cut, playback, score reload, invalid file, responsive layout and request isolation.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    run(browser.new_page(viewport={'width': 1360, 'height': 820}))
    browser.close()
