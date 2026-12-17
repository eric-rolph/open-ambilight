"""Exercise manual mode comparisons on Nightfall Showcase with no station or output."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(page, url):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(30000)
    page.goto(url, wait_until="domcontentloaded")
    expect(q("#status")).to_contain_text("400 fixtures")

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def shot(name):
        if path := os.environ.get("OA_SHOTS"):
            page.screenshot(path=Path(path) / ("fixture-" + name + ".png"))

    def resized(width, height):
        page.set_viewport_size({"width": width, "height": height})
        rect = q(".mode-desk").bounding_box()
        assert rect and 0 <= rect["x"] and rect["x"] + rect["width"] <= width + 1
        for selector in ("#md-close", "#md-stage", "#md-frames", "#md-channels", "#md-time"):
            expect(q(selector)).to_be_in_viewport()
        assert q(".mode-desk").evaluate("e => e.scrollWidth <= e.clientWidth + 1")

    original = export()
    page.keyboard.press("Control+k")
    prefix = "cue 7 fixture 1-4 indexedgobo 2@reverse25 only\ncue 8 arc lock"
    q("#sa-lines").fill(prefix)
    q("#sa-review").click()
    expect(q("#sa-apply")).to_be_enabled()
    q("#sa-modes").click()
    q("#md-selection").fill("0-4")
    q("#md-check").click()
    expect(q("#md-message")).to_have_attribute("data-state", "blocked")
    expect(q("#md-stage")).to_be_disabled()
    q("#md-selection").fill("1-4")
    q("#md-selection").press("Enter")
    q("#md-cue").select_option("7")
    # Supersede a pending run and verify it cannot re-enable an incompatible choice.
    q("#md-filter").fill("jdc1")
    q("[data-mode-key=jdc1-easy-11]").click()
    expect(q("#md-message")).to_have_attribute("data-state", "blocked", timeout=30000)
    expect(q("#md-stage")).to_be_disabled()
    expect(q("#md-frames")).to_be_disabled()
    shot("blocked")
    q("#md-filter").fill("rivale")
    q("[data-mode-key=rivale-42]").click()
    expect(q("#md-stage")).to_be_enabled(timeout=30000)
    expect(q("#md-map")).to_contain_text("260 → 168")
    expect(q("#md-sheet")).to_contain_text("Lower precision")
    q("#md-filter").fill("")
    shot("capabilities")
    q("#md-precision").check()
    expect(q("#md-message")).to_contain_text("Fine control required", timeout=30000)
    expect(q("#md-stage")).to_be_disabled()
    q("#md-precision").uncheck()
    q("#md-budget").fill("167")
    q("#md-budget").press("Tab")
    expect(q("#md-message")).to_contain_text("Limit is 167", timeout=30000)
    expect(q("#md-stage")).to_be_disabled()
    q("#md-budget").fill("168")
    q("#md-budget").press("Tab")
    expect(q("#md-stage")).to_be_enabled(timeout=30000)
    q("#md-program").click()
    expect(q("#md-sheet")).to_contain_text("Wheels")
    expect(q("#md-sheet")).to_contain_text("rivale-42:2@reverse25")
    expect(q("#md-sheet")).to_contain_text("Wheel tracking")
    shot("program")
    q("#md-channels").click()
    expect(q("#md-sheet")).to_contain_text("rivale-42:2@reverse25")
    expect(q("#md-sheet")).to_contain_text("33 frames at 40 Hz")
    shot("channels")
    assert q(".md-table").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
    q("#md-next").click()
    expect(q(".md-pages")).to_contain_text("13–24", timeout=30000)
    q("#md-prev").click()
    expect(q(".md-pages")).to_contain_text("1–12", timeout=30000)
    q("#md-fixture").select_option("3")
    expect(q("#md-map")).to_contain_text("Fixture 3 starts", timeout=30000)
    expect(q(".md-table tbody tr").first).to_contain_text("3 · indexedGobo")
    resized(850, 720)
    shot("tablet")
    resized(390, 844)
    shot("mobile")
    q("#md-features").click()
    shot("mobile-features")
    resized(1490, 920)
    q("#md-time").fill("-1")
    q("#md-time").press("Enter")
    expect(q("#md-stage")).to_be_disabled()
    expect(q("#md-message")).to_have_attribute("data-state", "blocked")
    q("#md-cue").select_option("7")
    expect(q("#md-stage")).to_be_enabled(timeout=30000)
    q("#md-stage").click()
    proposal = prefix + "\nfixtures 1-4 substitute rivale-42 slots 168"
    expect(q("#sa-lines")).to_have_value(proposal)
    expect(q("#sa-ack")).not_to_be_checked()
    expect(q("#sa-apply")).to_be_disabled()
    q("#sa-mode-review").click()
    expect(q("#md-selection")).to_have_value("1-4")
    expect(q("#md-budget")).to_have_value("168")
    expect(q("#md-frames")).to_be_enabled(timeout=30000)
    q("#md-stage").click()
    expect(q("#sa-lines")).to_have_value(proposal)
    q("#sa-ack").check()
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    saved = export()
    assert saved["fixtures"][4:] == original["fixtures"][4:]
    for old, new in zip(original["fixtures"][:4], saved["fixtures"][:4], strict=True):
        assert old["enabled"] and not new["enabled"]
        assert new["personality"]["catalog"] == "rivale-42"
        assert all(new[k] == old[k] for k in ("id", "dmxChannel", "dmxUniverse"))
    assert saved["cues"][7]["arc"]["locked"]
    q("#undo").click()
    assert export() == original
    q("#redo").click()
    assert export() == saved
    assert not errors, errors
    print("Nightfall substitution, conflicts, paging, responsive layout, draft revision, approval, Undo and Redo passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width":1490,"height":920}, reduced_motion="reduce", service_workers="block")
        try:
            check(page, sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4173/")
        finally:
            browser.close()
