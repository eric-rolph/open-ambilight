"""Run against local Vite dev. The editor receives synthetic fixture data only."""

import sys
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
assert urlparse(base).hostname in ("127.0.0.1", "localhost") and base.endswith("/")
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(service_workers="block", viewport={"width": 640, "height": 720})
    page.set_default_timeout(6000)
    page.route(base + "unit-grid", lambda r: r.fulfill(
        content_type="text/html",body="""<!doctype html><style>
        * {box-sizing:border-box} body {background:#15161f;font-family:Arial}
        input,button,select {background:#222535;border:1px solid #353749;color:white}
        </style><div id="grid" style="width:300px"></div>"""))
    page.goto(base + "unit-grid")
    page.evaluate("""async () => {
      const {drawGrid} = await import('/src/studio/gridEditor.ts');
      const {defaultSpread} = await import('/src/studio/selectionGrid.ts');
      const fixture = { id:'a', name:'<img src=x> Bar', ledCount:8192, profile:'rgb' };
      const root = document.querySelector('#grid');
      const draw = (spread,points) => {
        window.current = {spread,points};
        drawGrid(root,points,spread,[fixture],draw);
      };
      window.setup = size => {
        const points = Array.from({ length:size },(_,i) => ({ id:'a',cell:1+i,x:i,y:0,z:i }));
        window.initial = {spread:defaultSpread,points};
        draw(defaultSpread, points);
      };
      setup(8);
    }""")
    q = page.locator

    def set_number(key, n):
        el = q(f'[data-grid="{key}"]')
        el.fill(str(n))
        el.press("Tab")

    def fits():
        return q("#grid").evaluate("el=>el.scrollWidth <= el.clientWidth")

    assert fits()
    assert q("#grid img").count() == 0
    q('[data-grid="axis"]').select_option("x")
    set_number("every", 2)
    set_number("phase1", 180)
    set_number("wings", 2)
    expect(q(".sg-bar span")).to_have_text("4 / 8 active")
    set_number("member", 3)
    expect(q(".sg-member small")).to_contain_text("180°")
    q('[data-sg="reverse"]').click()
    expect(q(".sg-member small")).to_contain_text("0°")
    set_number("z", 35)
    assert page.evaluate("current.points[2].z === 35 && initial.points[2].z === 2 && initial.spread.every === 1")
    set_number("offset", 2)
    expect(q(".sg-error")).to_contain_text("offset")
    assert page.evaluate("current.spread.offset === 0")
    set_number("offset", 1)
    expect(q(".sg-error")).to_be_empty()
    q(".sg-plot canvas").click(position={"x":290,"y":45})
    expect(q(".sg-member strong")).to_contain_text("1.8")
    page.evaluate("setup(8192)")
    set_number("member",8192)
    expect(q(".sg-member strong")).to_contain_text("1.8192")
    assert fits()
    print("Grid editor passed 300 px, interval, phase, wings, reverse, coordinate isolation, invalid offset, canvas and 8,192 cells")
    browser.close()
