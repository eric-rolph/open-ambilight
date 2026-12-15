"""Rehearse a complete Nightfall stem mix in an isolated browser with no hardware."""
import json
import sys
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/").rstrip("/") + "/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce", service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: errors.append(r.url) if r.method == "POST" else None)
    # Prevent the public site's optional analytics from loading in this
    # disconnected test. Keep failing on any POST issued by Studio.
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.goto(base + "?show=nightfall&mix=stems&at=116.2", wait_until="domcontentloaded")
    page.click('[data-act="conduct"]')
    expect(page.locator("#study-summary")).to_contain_text("HTDemucs")
    page.select_option('[data-key="ai.horizon"]', 'short')
    page.select_option('[data-key="ai.horizon"]', 'off')
    page.select_option('[data-key="ai.horizon"]', 'long')
    page.click('[data-act="design"]')
    page.click('[data-act="project"]')
    page.locator('.sm-search input').fill("preflight")
    page.click('[data-act="preflight"]')
    page.click('[data-act="rigRehearsal"]')
    try:
        expect(page.locator("#rig-save")).to_be_visible(timeout=100000)
    except AssertionError:
        print(page.locator("dialog").inner_text(), errors)
        raise
    with page.expect_download() as dl:
        page.click("#rig-save")
    report = json.loads(dl.value.path().read_bytes())
    assert report["frames"] == 7309 and report["universes"] == 58 and report["fixtures"] == 400
    assert report["signal"] == "Nightfall measured" and len(report["cues"]) == 32
    assert report["blackoutsUnderLight"] == 32 and report["staleSlotSamples"] > 0
    assert not any(report[k] for k in ["darkErrors", "positionErrors", "missingCues", "mismatches", "neverLit"])
    assert not errors, errors
    if len(sys.argv) > 2:
        dl.value.save_as(sys.argv[2] + ".json")
        page.screenshot(path=sys.argv[2] + ".png")
    print("40 Hz · 400 fixtures · 58 universes · 32 blackout checks · p99 %.2f ms · %d frames >25 ms"
          % (report["p99Ms"], report["overBudget"]))
    browser.close()
