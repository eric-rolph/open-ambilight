"""Check multi-surface rehearsal, range edits, copy/paste, storage and mix isolation in Chrome."""
import re
import sys
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5284/").rstrip("/") + "/"
key = "open-ambilight-studio-6-nightfall-extended-counterpoint"


def run(browser):
    page = browser.new_page(viewport={"width": 1440, "height": 900},
                            reduced_motion="reduce", service_workers="block")
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.goto(base + "?show=nightfall&mix=counterpoint", wait_until="domcontentloaded")
    q = page.locator
    expect(q("#status")).to_contain_text("400 fixtures", timeout=20000)
    page.click("[data-act=assist]")
    q("#sa-target").select_option(label="Whole song")
    q("#sa-px summary").click()
    expect(q("#sa-px-ensemble")).to_contain_text("64")
    q("#sa-px-ensemble").click()
    steps = q("#sa-lines")
    expect(steps).to_have_value("cue 1-32 pixels ensemble")
    expect(q("#sa-ribbon [data-track]")).to_have_count(96)

    def cell(track, number):
        return q(f'#sa-ribbon [data-track="{track}"][data-column="{number-1}"]')

    # A cue that is less than a quarter of a second must still be clickable.
    cell("matrix", 6).click()
    expect(q("#sa-px-level")).to_have_value("6")
    cell("matrix", 6).press("ArrowRight")
    expect(q("#sa-cue")).to_have_value("6")
    expect(q("#sa-px-level")).to_have_value("84")
    cell("matrix", 7).press("ArrowDown")
    expect(q("#sa-px-surface")).to_have_value("strip-rim")
    q("[data-pixel-pattern=orbit]").click()
    q("#sa-px-color").select_option("ember")
    q("#sa-px-speed").press("Home")
    assert len(steps.input_value().splitlines()) == 2, steps.input_value()
    q("#sa-px-copy").click()
    cell("strip-ambient", 8).click()
    cell("strip-ambient", 11).click(modifiers=["Shift"])
    expect(q("#sa-px-target")).to_contain_text("4 editable")
    expect(q("#sa-px-target")).to_contain_text("showing cue 11")
    expect(q('#sa-ribbon [data-track][aria-pressed=true]')).to_have_count(4)
    q("#sa-px-paste").click()
    expect(q("#sa-px-speed")).to_have_value("-200")
    expect(q("#sa-px-color")).to_have_value("ember")
    expect(q("#sa-px-target")).to_contain_text("showing cue 11")
    q("#sa-restore").click()
    expect(q("#sa-px-color")).to_have_value("source")
    q("#sa-redo").click()
    expect(q("#sa-px-color")).to_have_value("ember")
    assert "strip-ambient" in steps.input_value()
    q("#sa-px-forget").click()
    q("#sa-before").click()
    expect(cell("strip-ambient", 8)).to_have_attribute("title", re.compile("Layers"))
    q("#sa-after").click()
    expect(cell("strip-ambient", 8)).to_have_attribute("title", re.compile("Orbit"))
    cell("strip-ambient", 11).click()
    q("#sa-px-lanes").uncheck()
    expect(q("#sa-ribbon [data-track]")).to_have_count(0)
    q("#sa-px-lanes").check()
    expect(q("#sa-ribbon [data-track]")).to_have_count(96)
    assert not page.evaluate("k=>localStorage.getItem(k)", key)
    q("#sa-apply").click()
    if q("#dialog").is_visible():
        q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    cues = page.evaluate("k=>JSON.parse(localStorage[k]).cues", key)
    assert all(c["pixels"]["target"] == "matrix" and len(c["pixelTracks"]) == 2 for c in cues)
    assert cues[6]["pixels"]["pattern"] == "chevrons" and cues[6]["pixels"]["level"] == 84
    assert [i+1 for i, c in enumerate(cues) if c["pixelTracks"][0]["palette"] == "ember"] == [7]
    assert [i+1 for i, c in enumerate(cues) if c["pixelTracks"][1]["palette"] == "ember"] == [8, 9, 10, 11]
    for i in range(7, 11):
        assert dict(cues[6]["pixelTracks"][0], target="strip-ambient") == cues[i]["pixelTracks"][1]
    page.reload(wait_until="domcontentloaded")
    page.click("[data-act=assist]")
    q("#sa-px summary").click()
    cell("strip-ambient", 8).click()
    expect(q("#sa-px-speed")).to_have_value("-200")
    q("#sa-px-reset").click()
    expect(cell("strip-ambient", 8)).to_have_attribute("title", re.compile("Layers"))
    expect(cell("strip-rim", 8)).not_to_have_attribute("title", re.compile("Layers"))
    brief = q("#sa-light-words")
    brief.fill("First drop backline strips silk gold speed -60")
    brief.press("Control+Enter")
    expect(q("#sa-px-speed")).to_have_value("-60")
    expect(q("#sa-px-surface")).to_have_value("strip-rim")
    for width in [1000, 760, 375, 320]:
        page.set_viewport_size({"width": width, "height": 820})
        expect(q("#sa-ribbon [data-track]")).to_have_count(96 if width > 760 else 0)
        for node in [".sa-scroll", "#sa-px"]:
            assert q(node).evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (width, node)
    assert not errors, errors
    assert not page.evaluate("localStorage.getItem('open-ambilight-studio-6')")
    print("Three tracks, 32 cues, keyboard, range, paste, compare, undo, reload and mobile controls passed.")
    page.close()


with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    run(chrome)
    chrome.close()
