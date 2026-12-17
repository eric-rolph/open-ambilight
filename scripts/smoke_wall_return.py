"""Exercise the two-window Program return using only local synthetic camera feeds."""
import io
import os
from pathlib import Path
import sys

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5264/').rstrip('/') + '/'
shots = os.getenv('OA_SHOTS')

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    p = browser.new_page(viewport={'width': 1520, 'height': 940}, reduced_motion='reduce',
                         service_workers='block')
    p.set_default_timeout(15000)
    faults = []
    p.on('pageerror', lambda e: faults.append(e.stack))
    p.context.add_init_script("""
        window.color='lime';
        navigator.mediaDevices.getUserMedia = async () => {
          const c=document.createElement('canvas')
          c.width=320; c.height=180
          const g=c.getContext('2d')
          const frame=()=>{g.fillStyle=window.color; g.fillRect(0,0,c.width,c.height)}
          frame()
          setInterval(frame,60)
          return c.captureStream(16)
        }
    """)
    q = p.locator
    p.goto(base, wait_until='domcontentloaded')
    expect(q('#play')).to_have_attribute('title','Play (Space)',timeout=30000)
    lane = q('#lanes').bounding_box()
    p.mouse.click(lane['x']+27/182.72*lane['width'], q('#ruler').bounding_box()['y']+6)
    box = q('#stage-gpu').bounding_box()

    def export():
        with p.expect_download() as d:
            p.keyboard.press('Control+s')
        return d.value.path().read_bytes()

    def view(name):
        p.wait_for_timeout(530)
        img = Image.open(io.BytesIO(p.screenshot(clip=box))).convert('RGB')
        if shots:
            Path(shots).mkdir(parents=True, exist_ok=True)
            img.save(Path(shots)/(name+'.png'))
        return img

    def change(a, b):
        return sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)

    project = export()
    before = view('program-off')
    q('[data-act="media"]:visible').first.click()
    with p.expect_popup() as pop:
        q('[data-act="wallLink"]').click()
    w = pop.value
    w.on('pageerror', lambda e: faults.append(e.stack))
    button = w.locator('#studioReturn button')
    expect(button).to_be_enabled(timeout=25000)
    w.locator('#camera').click()
    expect(w.locator('#clips button')).to_have_count(1)
    w.locator('#take').click()
    status = q('#status [data-act="media"]')
    expect(status).to_have_text('Wall Studio')
    button.click()
    expect(status).to_have_text('Wall preview')
    green = view('program-green')
    w.evaluate("window.color='red'")
    red = view('program-red')
    diff = change(red,green)
    print('Measured live frame change', diff, flush=True)
    assert diff > 1, faults
    assert project == export()
    button.click()
    expect(status).to_have_text('Wall Studio')
    restored = view('program-restored')
    assert change(before,restored) < .5
    button.click()
    expect(status).to_have_text('Wall preview')
    w.close()
    expect(status).to_have_count(0)
    assert change(before,view('program-closed')) < .5
    assert not faults, faults
    print('PASS · Program returned to stage, project unchanged, stop and close restored the authored wall.')
    browser.close()
