"""Rehearse six concurrent video feeds, isolated preview, timed takes and signal loss.
Chrome receives synthetic local MediaStreams. No camera, account or hardware required.
"""
from pathlib import Path
import os
import io
import sys

from PIL import Image
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5369/').rstrip('/') + '/'
shots = os.getenv("OA_SHOTS")

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    p = browser.new_page(viewport={'width': 1450, 'height': 1000}, reduced_motion='reduce')
    p.set_default_timeout(20000)
    faults = []
    p.on('pageerror', lambda e: faults.append(e.stack))
    q = p.locator
    p.add_init_script("""
        window.tracks = []
        window.colors = ['red','lime','blue','yellow','magenta','cyan','white']
        window.options = []
        navigator.mediaDevices.enumerateDevices = async () => [
          {kind:'videoinput',deviceId:'first',label:'Pit wide'},
          {kind:'videoinput',deviceId:'second',label:'Stage right'}
        ]
        navigator.mediaDevices.getUserMedia = async constraints => {
          options.push(constraints)
          const c = document.createElement('canvas')
          c.width=320; c.height=180
          const g = c.getContext('2d'), index=tracks.length
          const feed=c.captureStream(24), track=feed.getVideoTracks()[0]
          tracks.push(track)
          const timer=setInterval(()=>{
            if(track.readyState==='ended')return clearInterval(timer)
            g.fillStyle = colors[index]
            g.fillRect(0,0,c.width,c.height)
          },40)
          return feed
        }
    """)
    p.goto(base+'walls.html?panel=sources&at=31', wait_until='domcontentloaded')
    expect(q('#videoDevice')).to_be_visible(timeout=25000)
    q('#videoDevice').select_option('second')
    for i in range(6):
        q('#camera').click()
        expect(q('#clips button')).to_have_count(i+1)
    assert p.evaluate("options.every(item=>!item.audio && item.video.deviceId.exact==='second')")
    q('#layout').select_option('six')
    expect(q('#panes select')).to_have_count(6)
    expect(q('#onair')).to_have_text('Generator on wall')
    expect(q('#clips button').first).to_contain_text('Stage right')
    q('#take').click()
    expect(q('#onair')).to_contain_text('Six windows')
    expect(q('#clips [data-state=PGM]')).to_have_count(6)

    def check(expected):
        # Sample actual GPU output, compensating for browser letterboxing.
        data = q('#video').screenshot()
        img = Image.open(io.BytesIO(data)).convert('RGB')
        w, h = img.size
        scale = min(w/2,h)
        points = [(round(w/2+scale*(2*x-1)),round(h/2+scale*(y-.5))) for x,y,_ in expected]
        pixels = [img.getpixel(xy) for xy in points]
        for rgb,(_,_,mask) in zip(pixels,expected):
            assert tuple(int(c>54) for c in rgb)==mask,(pixels,expected)
    colors=[(1,0,0),(0,1,0),(0,0,1),(1,1,0),(1,0,1),(0,1,1)]
    grid=[((i%3+.5)/3,(i//3+.5)/2,c) for i,c in enumerate(colors)]
    check(grid)
    p.evaluate("colors[1]='yellow'")
    p.wait_for_timeout(250)
    check([(.5,.25,colors[3])])
    p.evaluate("colors[1]='lime'")
    if shots:
        Path(shots).mkdir(parents=True,exist_ok=True)
        p.screenshot(path=Path(shots)/'mix.png')
    for width in (320,390,768,1440):
        p.set_viewport_size({'width':width,'height':900})
        assert q('#sourcesPanel').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width
        if width==390 and shots:
            q('#sourcesPanel').screenshot(path=Path(shots)/'mix-phone.png')

    q('#layout').select_option('split')
    q('#spare').select_option('3')
    # Preview swap while the six-way mix keeps playing.
    q('#panes select').first.select_option('2')
    check(grid)
    q('#snap').select_option('1')
    q('#take').click()
    expect(q('#scheduled')).to_be_visible()
    q('#layout').select_option('inset')
    q('#play').click()
    expect(q('#onair')).to_contain_text('Side by side')
    q('#play').click()
    check([(.25,.5,colors[1]),(.75,.5,colors[0])])
    p.evaluate('tracks[1].stop()')
    expect(q('#lostFeed')).to_contain_text('Backup on wall')
    check([(.25,.5,colors[2]),(.75,.5,colors[0])])
    q('#camera').click()
    expect(q('#clips button')).to_have_count(6)
    check([(.25,.5,colors[2]),(.75,.5,colors[0])])
    p.evaluate('tracks[0].stop()')
    expect(q('#onair')).to_have_text('Generator on wall')
    q('#return').click()
    expect(q('#script')).to_have_attribute('aria-pressed','true')
    q('#record').click()
    q('#layout').select_option('quad')
    expect(q('#take')).to_be_disabled()
    expect(q('#mixHint')).to_contain_text('Record saves one source')
    q('#script').click()
    q('#snap').select_option('0')
    q('#layout').select_option('inset')
    q('#take').click()
    check([(.3,.4,colors[2]),(.8,.75,colors[3])])
    q('#stage').click()
    expect(q('#stage-gpu')).to_be_visible()
    q('#stopAll').click()
    expect(q('#clips button')).to_have_count(0)
    assert p.evaluate("tracks.every(t=>t.readyState==='ended')")
    assert not faults, faults
    print("PASS. Six video feeds, GPU pixels, preview isolation, cue snapshot, backup, reuse, generator, record guard, device choice, mobile widths and teardown.")
    browser.close()
