"""Optional Chrome check of synthetic strip ballots. Run python tests/smoke_direction_ballot.py."""

from pathlib import Path
import json
from tempfile import TemporaryDirectory
from test_direction_ballot import moving_strip, ballot
from playwright.sync_api import sync_playwright, expect


def run(root):
    folder = root / "strip-qualification"
    src = root / "strip-test.json"
    src.write_text(json.dumps(moving_strip()), encoding="utf8")
    ballot.build(src, folder)
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        p = b.new_page(
            viewport={"width": 1440, "height": 930}, service_workers="block", reduced_motion="reduce"
        )
        p.set_default_timeout(4000)
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
        p.goto((folder / "ballot.html").as_uri())
        q = p.locator
        expect(q("#scope")).to_contain_text("120 pixels")
        expect(q("#clock")).to_contain_text("00:00.00")
        q("#sample").click()

        def leds(side):
            return q("#" + side).evaluate("""c => {
       const g=c.getContext('2d'), w=c.width,h=c.height;
       const edge=Math.min(14,Math.max(2,Math.floor((w-120)/2))),width=w-2*edge;
       const y=26+Math.round(h*.14*.5);
       return Array.from({length:120},(_,i)=>Array.from(g.getImageData(edge+Math.round(i*width/120),y,1,1).data).slice(0,3));
      }""")

        for width in [320, 390, 768, 1440]:
            p.set_viewport_size({"width": width, "height": 930})
            assert p.evaluate("document.body.scrollWidth<=innerWidth"), width
            expect(q("#A")).to_have_attribute("width", str(q("#A").evaluate("c=>c.clientWidth")))
            expect(q("#levelA")).to_have_text("00:00.00")
            a = leds("A")
            opposite = leds("B")
            assert len(a) == 120 and a != opposite and a == opposite[::-1], (width, a, opposite)
            assert a.count([255, 120, 60]) == 20 and a.count([0, 0, 0]) == 100, width

        # The two time histories must show the opposite travel directions too.
        def corners(side):
            return q("#" + side).evaluate("""c => {
                const ctx=c.getContext('2d'), w=c.width, h=c.height;
                const top=50+Math.round(h*.14), height=h-22-top;
                const peak=(fx,fy)=>ctx.getImageData(14+Math.round((w-28)*fx),top+Math.round(height*fy),1,1).data[0];
                return [peak(.03,.1),peak(.97,.1),peak(.03,.9),peak(.97,.9)];
            }""")

        front = [255, 0, 0, 255]
        back = [0, 255, 255, 0]
        assert corners("A") == (front if a[0][0] else back)
        assert corners("B") == (back if a[0][0] else front)
        q("#nextFrame").click()
        expect(q("#time")).to_have_value("0.2")
        assert leds("A") != a
        q("#time").press("ArrowLeft")
        expect(q("#time")).to_have_value("0")
        assert leds("A") == a
        q("#moment").select_option(index=2)
        expect(q("#clock")).to_contain_text("00:06.00")
        assert leds("A") == leds("B")
        q("#time").press("End")
        expect(q("#clock")).to_contain_text("00:12.00")
        assert leds("A") == opposite and leds("B") == a
        expect(q("#nextFrame")).to_be_disabled()
        q("#time").press("Home")
        q("#play").click()
        expect(q("#clock")).not_to_contain_text("00:00.00")
        expect(q("#levelA")).not_to_have_text("00:00.00")
        q("#play").click()
        assert leds("A") != a
        assert not errors, errors
        print(
            "PASS opposite, identical-mean RGB chases. All 120 RGB triples read back in simulated order at four widths. Matched at midpoint, swapped at end. Smoothed playback and exact frame stepping passed."
        )
        b.close()


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    with TemporaryDirectory() as temp:
        run(Path(temp))
