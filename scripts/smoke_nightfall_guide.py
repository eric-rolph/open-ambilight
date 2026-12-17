"""Check the demo picker, real paired renders and study destinations in muted Chrome."""
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/").rstrip("/") + "/"
shots = os.environ.get("OA_SHOTS")


def check(page):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def shot(label, selector="#dialog"):
        if shots:
            Path(shots).mkdir(parents=True, exist_ok=True)
            q(selector).screenshot(path=str(Path(shots) / (label + ".png")))

    def fits(selector="#dialog"):
        assert q(selector).evaluate("el => el.scrollWidth <= el.clientWidth + 1"), selector

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return download.value.path().read_bytes()

    page.goto(base, wait_until="domcontentloaded")
    expect(q("#transport .audio")).to_contain_text("Showcase", timeout=20000)
    initial = export()
    q("#transport .audio").click()
    expect(q(".concert-choices button")).to_have_count(2)
    expect(q('[data-act="source:nightfall"]')).to_have_count(0)
    expect(q('[data-act="source:demo"]')).to_contain_text("Synth study")
    expect(q('#dialog [data-act^="concert:"]')).to_have_count(2)
    fits()
    shot("picker")
    q('[data-act="nightfallGuide"]').click()
    expect(q("#ng-archive")).not_to_have_attribute("open", "")
    expect(q("[data-compare]")).to_have_count(4)
    fits()
    shot("guide")
    for mix, name, time in [
        ("showcase", "Touring", "00:31.000"),
        ("counterpoint", "Video backdrop", "02:21.000"),
        ("voices", "Counterpoint", "00:31.000"),
        ("stems", "Encore", "01:59.000"),
    ]:
        q(f'[data-compare="{mix}"]').click()
        expect(q("#fr-go")).to_be_enabled(timeout=20000)
        expect(q("#fr-base")).to_have_value(name)
        expect(q("#fr-images")).to_have_attribute("data-time", time)
        expect(q("#fr-source")).to_contain_text("Nightfall analysis")
        expect(q("#fr-stage")).to_have_attribute("data-mode", "pair")
        expect(q("#fr-images canvas")).to_have_count(2)
        assert q("#fr-images canvas").evaluate_all("c => c[0].toDataURL() !== c[1].toDataURL()")
        fits(".frame-review")
        shot(mix, ".frame-review")
        change = q("#fr-change").inner_text()
        assert float(change.split("%")[0].lstrip("<")) > 5, (mix, change)
        expect(q(".fr-guidance")).to_contain_text(q(f'[data-compare="{mix}"]').locator("xpath=../..").locator("p").inner_text())
        print(mix, change, flush=True)
        expect(q("#fr-go")).to_have_text("Open B here")
        q("#fr-passage").click()
        expect(q("#fr-loop")).to_have_attribute("aria-pressed", "true")
        expect(q("#fr-play")).to_have_attribute("aria-pressed", "true")
        page.wait_for_function('''([a,b]) => {
            const t = Number(document.getElementById("fr-scrub").value)
            return t >= a && t < b
        }''', arg={"showcase": (28.33,29.99), "counterpoint": (138.93,140.6),
                   "voices": (30.20,30.95), "stems": (116.44,118.9)}[mix])
        q("#fr-play").click()
        expect(q("#fr-go")).to_be_enabled(timeout=20000)
        if mix == "counterpoint":
            q("#fr-scrub").fill("121")
            expect(q("#fr-images")).to_have_attribute("data-time", "02:01.000")
            q('[data-mode="diff"]').click()
            expect(q("#fr-images canvas")).to_have_count(1)
        q("#fr-close").click()
        expect(q(".nightfall-guide")).to_be_visible()
    for width in (320, 390, 768):
        page.set_viewport_size({"width": width, "height": 818})
        fits()
        if width == 390:
            shot("phone")
    q("#ng-archive summary").click()
    expect(q('[data-act="concert:nightfall-original"]')).to_be_visible()
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 1440, "height": 990})
    assert export() == initial, "Inspecting factory renders must not modify the show"
    page.keyboard.press("/")
    q('[data-phase="practice"]').click()
    expect(q('.sm-entry[data-act^="concert:"]')).to_have_count(2)
    shot("practice")
    q(".sm-search input").fill("Nightfall")
    expect(q(".sm-entry[data-practice]")).to_have_count(2)
    q(".sm-search input").fill("counterpoint")
    expect(q(".sm-entry[data-practice]")).to_have_count(1)
    q('.sm-entry[data-act="nightfallGuide"]').click()
    q('[data-study="touring"]').click()
    expect(q("#rm-summary")).to_contain_text("101", timeout=20000)
    q("#rm-small").click()
    expect(q("#rm-summary")).to_contain_text("93")
    page.goto(base + "?show=nightfall&mix=showcase&panel=guide&at=42", wait_until="domcontentloaded")
    expect(q("#ng-here")).to_be_checked(timeout=20000)
    q("#ng-here").uncheck()
    q('[data-study="redrocks"]').click()
    expect(q('[data-act="camera"]')).to_contain_text("Row 36 · Seat 94", timeout=20000)
    expect(q("#time")).to_contain_text("00:32")
    q("#transport .audio").click()
    q('[data-act="nightfallGuide"]').click()
    q('[data-compare="voices"]').click()
    q("#fr-scrub").fill("41.75")
    expect(q("#fr-images")).to_have_attribute("data-time", "00:41.750", timeout=20000)
    q("#fr-go").click()
    page.wait_for_url(base + "?show=nightfall&mix=voices&at=41.750&paused=1")
    expect(q("#time")).to_have_text("00:41.75", timeout=20000)
    expect(q("#transport .audio")).to_contain_text("Nightfall · Three Voices")
    q("button.quick-new").click()
    q('[data-key="template"]').select_option("arena")
    q('[data-act="create"]').click()
    expect(q("#top .project")).to_have_text("Arena stage")
    # An arena created with the Nightfall recording keeps its audio, without a mix label.
    expect(q("#transport .audio")).to_have_text("Nightfall")
    q("#undo").click()
    expect(q("#transport .audio")).to_contain_text("Nightfall · Three Voices")
    page.goto(base + "?show=nightfall-original", wait_until="domcontentloaded")
    expect(q("#transport .audio")).to_have_text("Synth study", timeout=20000)
    expect(q("#wave")).to_have_attribute("data-duration", "120")
    q("#transport .audio").click()
    expect(q('[data-act="source:demo"]')).to_have_count(0)
    expect(q('[data-act="source:nightfall"]')).to_be_visible()
    assert not errors, errors
    print("Two performances, four synchronized comparisons, unchanged show, patch and seat studies passed.")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    check(browser.new_page(viewport={"width": 1440, "height": 990}))
    browser.close()
