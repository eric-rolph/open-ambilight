"""Rehearse Studio navigation on a 400-fixture preview without opening device outputs."""
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_music import synthesize
else:
    from smoke_music import synthesize


def exercise(page, site, folder):
    q = page.locator
    search = q(".sm-search input")
    results = q(".sm-results .sm-entry")
    press = page.keyboard.press
    sheet = q("#sheet .table")

    def capture(name):
        if folder:
            page.screenshot(path=str(folder / (name + ".png")))

    def find(term):
        press("/")
        expect(search).to_be_focused()
        search.fill(term)

    def close():
        if search.is_visible() and search.input_value():
            search.press("Escape")
        press("Escape")
        expect(q("#dialog")).to_be_hidden()

    def view(mode):
        q(f'#top nav [data-act="{mode}"]').click()
        expect(q("#studio")).to_have_attribute("data-mode", mode)

    def scroll(x, y):
        return sheet.evaluate("""(el, p) => {
            el.scrollTo(...p)
            return [el.scrollLeft, el.scrollTop]
        }""", [x, y])

    def position():
        return sheet.evaluate("el => [el.scrollLeft, el.scrollTop]")

    def export_show():
        with page.expect_download() as copy:
            press("Control+s")
        return json.loads(copy.value.path().read_bytes())

    page.goto(site + "?show=nightfall&mix=redrocks&at=42", wait_until="domcontentloaded", timeout=60000)
    q("#top .find-tools").wait_for()
    if q("#play").get_attribute("title").startswith("Pause"):
        q("#play").click()
    original = export_show()
    find("")
    capture("show-tools")
    for address, action, detail in [("U1.035", "inspectFixture:0", "Slot 35 · Fixed gobo"),
                                     ("DMX U26.086", "inspectFixture:320", "Slot 86 · Cell 20 red")]:
        search.fill(address)
        expect(results).to_have_count(1)
        expect(results).to_have_attribute("data-act", action)
        expect(results).to_contain_text(detail)
    search.fill("U1.513")
    expect(results).to_have_count(0)
    search.press("Escape")
    print("Exact slot lookup identified the fixed gobo and cell 20 on the GLP rail.")
    expect(q("#sm-overview")).to_contain_text("400 fixtures")
    q('[data-phase="program"]').click()
    search.fill("fixture 400")
    expect(results).to_have_count(1)
    expect(results).to_contain_text("Apron 32")
    search.press("ArrowDown")
    expect(results).to_be_focused()
    press("Escape")
    expect(search).to_have_value("")
    expect(q('[data-phase="program"]')).to_have_attribute("aria-pressed", "true")
    search.fill("undo")
    expect(results).to_have_count(1)
    expect(results).to_have_attribute("data-act", "undo")
    search.fill("Add light")
    expect(results).to_have_attribute("data-act", "addFixture")
    search.fill("tracking")
    q('.sm-results [data-pin="tracking"]').click()
    close()
    find("")
    expect(q('.sm-pinned [data-act="tracking"]')).to_be_visible()
    assert json.loads(page.evaluate("localStorage.getItem('open-ambilight-tool-pins-v1')")) == ["tracking"]
    search.fill("dmx 1.001")
    expect(results).to_have_attribute("data-act", "inspectFixture:0")
    search.fill("fixture 400")
    search.press("Enter")
    expect(q('[data-key="fixture.name"]')).to_have_value("Apron 32")
    find("cue 23")
    expect(results).to_have_count(1)
    search.press("Enter")
    expect(q("#cue-now")).to_contain_text("23 ·")
    expect(q("#play")).to_have_attribute("title", "Play (Space)")
    page.set_viewport_size({"width": 1024, "height": 768})
    view("cues")
    expect(q('#sheet [data-cue="22"]')).to_be_in_viewport()
    start = q('[data-key="cue.1.time"]')
    assert abs(float(start.input_value()) - original["cues"][1]["time"]) <= 0.0005
    assert len(start.input_value().partition(".")[2]) <= 3
    start.focus()
    start.press("Tab")
    sheet.focus()
    assert export_show() == original, "Browsing cue timing changed the saved production"
    cue_position = scroll(180, 433)
    view("patch")
    for _ in range(3):
        q('#sheet [data-act="nextPage"]').click()
    expect(sheet).to_have_attribute("data-page", "3")
    patch_position = scroll(325, 740)
    assert min(*cue_position, *patch_position) > 0, (cue_position, patch_position)
    view("cues")
    assert position() == cue_position, position()
    view("patch")
    assert position() == patch_position, position()
    expect(sheet).to_have_attribute("data-page", "3")
    q('#sheet [data-act="fixture:399"]').click()
    expect(q('[data-key="fixture.name"]')).to_have_value("Apron 32")
    view("patch")
    expect(sheet).to_have_attribute("data-page", "3")
    expect(q('#sheet [data-act="fixture:399"]')).to_be_in_viewport()
    capture("patch-return")
    print("Show lookup, pins, cue selection and independent Patch and Cues scroll passed.")
    # Open a real editor from a guided task while in Patch. Browsing the
    # guide or cancelling the editor must have no effect on the show.
    find("")
    guide = q("#sm-task")
    routes = {
        "song": ["source", "conduct", "arc", "refine", "motion", "showFiles"],
        "rig": ["venue", "buildSet", "profiles", "addFixture", "patchStudio", "preflight"],
        "theatre": ["programmer", "tracking", "timing", "marks", "stackEdit", "monitor"],
        "return": ["compareMvr", "importMvr:cad", "programSources:cue", "preflight", "exchange"],
        "direct": ["programSources:cue", "equipment:review", "assist", "refine", "timing", "showFiles"],
        "handoff": ["exchange", "showFiles", "exchange:native", "compareMvr", "preflight", "rigLab"],
        "check": ["preflight", "equipment:review", "rigLab", "workerDesk", "packages"],
    }
    q('[data-phase="exchange"]').click()
    expect(q('.sm-starts [data-guide="handoff"]')).to_be_visible()
    expect(q('.sm-starts [data-guide="return"]')).to_be_visible()
    q('[data-phase="all"]').click()
    for term in ("3D stage", "mount off", "split view", "CAD revision"):
        search.fill(term)
        expect(results.first).to_have_attribute("data-act", "importMvr:cad")
    search.fill("")
    q('.sm-starts [data-guide="direct"]').click()
    expect(guide).to_have_value("direct")
    expect(results.first).to_be_focused()
    for question, task in (("How do I sync lights to music?", "song"), ("round trip", "handoff"),
                           ("changed truss", "return"), ("How do I compare stages?", "return"),
                           ("test without hardware", "check"), ("Why are my lights lagging?", "check"),
                           ("Check a returned project", "handoff")):
        search.fill(question)
        search.press("ArrowDown")
        expect(q('[data-guide="' + task + '"]')).to_be_focused()
        press("Enter")
        expect(guide).to_have_value(task)
        expect(results.first).to_be_focused()
    for task, actions in routes.items():
        guide.select_option(task)
        assert results.evaluate_all("els => els.map(e => e.dataset.act)") == actions
        if task == "check":
            expect(q('.sm-guide [data-act="workerDesk"]')).to_contain_text("Timing history")
        if task == "handoff":
            expect(q('.sm-guide [data-act="rigLab"]')).to_contain_text("Current show")
        if task == "return":
            step = q('.sm-guide [data-act="importMvr:cad"]')
            expect(step).to_contain_text("Split view")
            expect(step).to_contain_text("mount offsets")
        for width in (320, 390, 768, 1440):
            page.set_viewport_size({"width": width, "height": 850})
            for selector in ("#dialog", ".sm-guide", ".sm-results", ".sm-context"):
                assert q(selector).evaluate("e => e.scrollWidth <= e.clientWidth+1"), (task, width, selector)
            if task == "return" and width == 1440:
                capture("guide-drawing")
    guide.select_option("song")
    search.fill("fixture 400")
    expect(results).to_have_count(1)
    search.press("Escape")
    expect(guide).to_have_value("song")
    q('.sm-guide [data-act="refine"]').click()
    expect(q("#rev-prompt")).to_be_visible()
    expect(q("#studio")).to_have_attribute("data-mode", "design")
    close()
    assert export_show() == original
    find("")
    expect(guide).to_have_value("song")
    expect(q('.sm-guide [data-last] .sm-entry')).to_have_attribute('data-act', 'refine')
    expect(q(".sm-progress output")).to_have_text("0 of 6 marked")
    q('[data-mark="source"]').press("Space")
    expect(q(".sm-progress output")).to_have_text("1 of 6 marked")
    q('[data-resume]').click()
    expect(q('.sm-guide [data-act="conduct"]')).to_be_focused()
    expect(guide).to_have_value("song")
    capture("marked-song")
    guide.select_option("direct")
    expect(q(".sm-progress output")).to_have_text("0 of 6 marked")
    q('[data-mark="refine"]').check()
    guide.select_option("song")
    expect(q('[data-mark="refine"]')).not_to_be_checked()
    expect(q('[data-mark="source"]')).to_be_checked()
    q('.sm-guide [data-act="source"]').click()
    expect(q('#dialog [data-act="loadAudio"]')).to_be_visible()
    close()
    find("")
    expect(q(".sm-progress output")).to_have_text("1 of 6 marked")
    search.press("ArrowDown")
    expect(q('.sm-guide [data-act="conduct"]')).to_be_focused()
    q("[data-reset-marks]").click()
    expect(q(".sm-progress output")).to_have_text("0 of 6 marked")
    expect(q("[data-resume]")).to_be_focused()
    guide.select_option("direct")
    expect(q('[data-mark="refine"]')).to_be_checked()
    for box in q('[data-mark]').all():
        box.check()
    expect(q("[data-resume]")).to_be_disabled()
    expect(q(".sm-progress output")).to_have_text("6 of 6 marked")
    close()
    assert export_show() == original
    find("compare DMX channels")
    expect(q('[data-guide="return"]')).to_be_visible()
    search.press("Escape")
    guide.select_option("check")
    q('.sm-guide [data-act="preflight"]').click()
    expect(q("#preflightExport")).to_be_visible()
    close()
    view("live")
    find("")
    expect(guide).to_be_hidden()
    expect(q("[data-mark]")).to_have_count(0)
    search.fill("how to light a song")
    expect(q('[data-guide]')).to_have_count(0)
    close()
    find("cue 7")
    expect(results).to_be_disabled()
    search.press("Enter")
    expect(q("#studio")).to_have_attribute("data-mode", "live")
    expect(search).to_be_visible()
    close()
    view("design")
    find("")
    expect(guide).to_have_value("check")
    q('[data-end-guide]').click()
    expect(q('[data-phase="all"]')).to_have_attribute("aria-pressed", "true")
    expect(q('.sm-pinned [data-act="tracking"]')).to_be_visible()
    close()
    print("Seven task guides on four widths, Patch to Refine, audio, preflight, Live isolation and pins passed.")
    find("REAPER")
    search.press("Enter")
    expect(q("#ef-query")).to_have_value("REAPER")
    expect(q(".ef-list")).to_contain_text("REAPER")
    expect(q('.fe-tabs [aria-pressed="true"]')).to_have_count(0)
    capture("exchange-search")
    press("Escape")
    expect(q("#ef-query")).to_have_value("")
    expect(q('.fe-tabs [aria-pressed="true"]')).to_have_count(1)
    close()
    find("festival.vwx")
    search.press("Enter")
    expect(q("#np-open")).to_be_visible()
    close()
    print("Live guard, app lookup and vendor project handoff passed.")
    for width in (1920, 1536, 1440, 1366, 1150, 1024, 960, 768, 741, 740, 480, 390, 360, 320):
        page.set_viewport_size({"width": width, "height": 844})
        for key in ("#top .project", "#top .find-tools", "#top nav", '#top [data-act="black"]'):
            box = q(key).bounding_box()
            assert box and box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (key, width, box)
    page.set_viewport_size({"width": 390, "height": 844})
    q("#top .find-tools").click()
    capture("mobile-tools")
    search.fill("fixture 400")
    results.click()
    expect(q('[data-key="fixture.name"]')).to_be_visible()
    view("cues")
    scroll(0, 0)
    expect(q('#sheet [data-act="editCue:0"]')).to_be_in_viewport()
    capture("mobile-cues")
    view("patch")
    scroll(0, 0)
    q('#sheet [data-act="fixture:300"]').click()
    expect(q('[data-key="fixture.name"]')).to_be_visible()
    print("Header widths, mobile look editing and mobile fixture inspection passed.")
    page.set_viewport_size({"width": 1366, "height": 820})
    with TemporaryDirectory() as tmp:
        song = Path(tmp) / "Rehearsal.wav"
        synthesize(song)
        q("#top .project").click()
        with page.expect_file_chooser() as picker:
            q('.sm-file [data-act="open"]').click()
        picker.value.set_files(song)
        expect(q('#studio [data-act="source"]:visible').first).to_contain_text("Rehearsal", timeout=30000)
    print("Open file routed a generated WAV to the audio source.")
    page.goto(site + "?show=strip", wait_until="domcontentloaded")
    page.set_viewport_size({"width": 390, "height": 844})
    q("#top .find-tools").click()
    guide.select_option("direct")
    expect(q(".sm-progress output")).to_have_text("0 of 6 marked")
    q('[data-mark="programSources:cue"]').check()
    capture("marked-strip")
    guide.select_option("theatre")
    expect(q('.sm-guide [data-act="marks"]')).to_have_count(0)
    q('.sm-guide [data-act="balance"]').click()
    expect(q('#dialog.show-menu')).to_have_count(0)
    expect(q('#dialog[open]')).to_have_attribute('aria-label', 'Cue balance')
    close()
    q("#top .find-tools").click()
    guide.select_option("song")
    expect(q("#sm-overview")).to_contain_text("1 fixture · 120 pixels")
    expect(q(".sm-guide")).to_contain_text("120 pixels")
    expect(q('.sm-guide [data-act="media"]')).to_be_visible()
    expect(q('.sm-guide [data-act="motion"]')).to_have_count(0)
    capture("guide-strip")
    q('.sm-guide [data-act="conduct"]').click()
    expect(q("#studio")).to_have_attribute("data-mode", "conduct")
    print("Single-strip music guide used pixel mapping and opened Show Director.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Tests require Python assertions.")
    site = sys.argv[1].rstrip("/") + "/"
    folder = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if folder:
        folder.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": 1366, "height": 820}, service_workers="block")
            errors = []
            page.set_default_timeout(18000)
            page.on("pageerror", lambda e: errors.append(e.stack))
            page.on("request", lambda req: errors.append(req.url) if req.method == "POST" else None)
            page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())
            exercise(page, site, folder)
            assert not errors, errors
        finally:
            browser.close()
