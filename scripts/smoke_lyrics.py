"""Check script timing, repeat edits, loop playback and autosave in isolated Chrome.

python scripts/smoke_lyrics.py http://localhost:5191/
Use http://127.0.0.1:5191/ --model to check the local launcher with synthetic text.
"""
import argparse
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("base", nargs="?", default="http://localhost:5191/")
parser.add_argument("--model", action="store_true")
args = parser.parse_args()
base = args.base.rstrip("/") + "/"
if args.model and base != "http://127.0.0.1:5191/":
    parser.error("Use the loopback launcher for model tests.")


def exercise(page):
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.on("request", lambda r: requests.append(r.url))
    page.on("dialog", lambda d: d.accept())
    page.set_default_timeout(10000)
    page.goto(base + "?show=who-else", wait_until="domcontentloaded")
    page.click("#concert-silent")
    page.keyboard.press("v")
    expect(page.locator("#ly-lines button")).to_have_count(28)
    page.click('[data-ly="5"]')
    page.select_option("#ly-scope", "repeat")
    page.fill("#ly-brief", "blue to pink sweep over 2 beats at 80%")
    page.click("#ly-direct")
    expect(page.locator(".ly-picked")).to_have_count(8)
    expect(page.locator("#ly-shape")).to_have_value("sweep")
    expect(page.locator("#ly-color")).to_have_value("#2660ff")
    page.click('[data-ly="14"]')
    expect(page.locator("#ly-color")).to_have_value("#ff49a8")
    page.select_option("#ly-scope", "line")
    page.select_option("#ly-shape", "bloom")
    page.click("#ly-undo")
    expect(page.locator("#ly-shape")).to_have_value("sweep")
    page.click("#ly-redo")
    expect(page.locator("#ly-shape")).to_have_value("bloom")
    page.click("#ly-original")
    expect(page.locator("#ly-label")).to_have_text("Original")
    page.click("#ly-original")
    page.click("#ly-zoom")
    pin = page.locator("#ly-pin").bounding_box()
    assert pin
    page.mouse.move(pin["x"]+9, pin["y"]+6)
    page.mouse.down()
    page.keyboard.down("Shift")
    page.mouse.move(pin["x"]+45, pin["y"]+6, steps=5)
    page.mouse.up()
    page.keyboard.up("Shift")
    moved = float(page.input_value("#ly-start"))
    turns = (moved - 0.09) * 134 / 60
    assert moved > 110 and abs(turns - round(turns)) < 0.002, moved
    page.click("#ly-undo")
    expect(page.locator("#ly-start")).to_have_value("110")
    page.click("#ly-audition")
    page.wait_for_function("document.querySelector('#ly-time').innerText.startsWith('01:51')")
    page.wait_for_function("document.querySelector('#ly-time').innerText.startsWith('01:49')")
    page.click("#ly-audition")
    page.click("#ly-apply")
    expect(page.locator("dialog[open]")).to_have_count(0)

    def stored():
        return page.evaluate("JSON.parse(localStorage['open-ambilight-studio-6-who-else']).lyrics")

    lines = stored()
    assert sum(1 for line in lines if line.get("accent")) == 8
    assert lines[14]["accent"]["shape"] == "bloom"
    assert lines[5]["accent"]["shape"] == "sweep"
    assert not lines[20].get("accent")
    page.keyboard.press("Control+z")
    assert not any(line.get("accent") for line in stored())
    page.keyboard.press("Control+y")
    assert stored() == lines
    page.click("#transport .audio")
    page.click('dialog[open] [data-act="lyrics"]')
    page.click("#ly-import")
    page.fill("#ly-pastebox", "[99:59] This starts too late")
    expect(page.locator("#ly-replace")).to_be_disabled()
    page.fill("#ly-pastebox", "Sun behind the rain\nBroken window\nShine again")
    page.click("#ly-replace")
    expect(page.locator("#ly-export")).to_be_disabled()
    page.click("#ly-play")
    for _ in range(3):
        page.wait_for_timeout(280)
        page.keyboard.press("t")
    expect(page.locator("#ly-count")).to_have_text("3 / 3 timed")
    page.click("#ly-play")
    page.select_option("#ly-scope", "all")
    if args.model:
        page.fill("#ly-brief", "Turn the first line into a gold bloom, the second into a blue echo and the third into a strong pink sweep")
        page.click("#ly-ai")
        expect(page.locator("#ly-ai")).to_have_text("Ask AI", timeout=75000)
        print("Model draft", page.locator("#ly-status").inner_text())
        assert page.locator("#ly-status").inner_text().startswith("line ")
        assert page.locator("#ly-lines i").evaluate_all(
            """dots => dots.every(dot => dot.style.getPropertyValue('--ink') !== 'transparent')"""
        )
    page.click("#ly-score")
    expect(page.locator("#ly-shape")).not_to_have_value("")
    with page.expect_download() as pending:
        page.click("#ly-export")
    script = pending.value.path().read_text(encoding="utf8")
    assert script.count("[") == 3 and "Broken window" in script
    page.click("#ly-close")
    assert stored() == lines
    page.set_viewport_size({"width": 390, "height": 844})
    page.reload(wait_until="domcontentloaded")
    page.click("#concert-silent")
    page.keyboard.press("v")
    page.fill("#ly-search", "did we tell")
    expect(page.locator("#ly-lines button")).to_have_count(4)
    page.select_option("#ly-scope", "matches")
    page.click("#ly-score")
    expect(page.locator(".ly-picked")).to_have_count(4)
    assert page.evaluate("""() => [...document.querySelectorAll('#dialog, .ly-controls, .ly-script, .ly-text, .ly-grade, .ly-transport, .ly-top, #ly-lines')].every(x => x.scrollWidth <= x.clientWidth + 1)""")
    assert not any("soundcloud.com" in s for s in requests)
    if not args.model:
        assert not any("/api/direct" in s or "/api/routed" in s for s in requests)
    assert not errors, errors
    print("Repetition, manual revision, compare, loop, import, tap, score, export, undo, reload and mobile passed.")


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True, args=["--mute-audio", "--enable-gpu"])
    try:
        exercise(browser.new_page(service_workers="block", reduced_motion="reduce"))
    finally:
        browser.close()
