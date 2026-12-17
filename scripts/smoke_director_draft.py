"""Check the Director preview, saved show and cue editor on an isolated local Studio build."""
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_music import synthesize
else:
    from smoke_music import synthesize


def rehearse(page, site, song):
    q = page.locator

    def click(name):
        q(f'[data-act="{name}"]:visible').first.click()

    def mode(value):
        expect(q("#studio")).to_have_attribute("data-mode", value)

    def save(choice=None):
        with page.expect_download() as pending:
            page.keyboard.press("Control+s")
            if choice:
                click(choice)
        return json.loads(pending.value.path().read_bytes())

    page.goto(site + "?show=nightfall&mix=redrocks&at=17", wait_until="domcontentloaded", timeout=45000)
    original = save()
    assert len(original["fixtures"]) == 400
    click("conduct")
    expect(q("#score-clips .clip")).to_have_count(32)
    click("design")
    mode("design")
    expect(q("#dialog")).to_be_hidden()

    click("conduct")
    click("aiWrite")
    expect(q("#director-state .ready")).to_be_visible()
    expect(q(".score-count")).to_contain_text("Draft")
    expect(q("#saving")).to_contain_text("unsaved")
    draft = save("draftPrimary")
    assert draft["cues"] != original["cues"]
    assert draft["fixtures"] == original["fixtures"]
    assert save("draftAlternative") == original
    mode("conduct")

    # Compare two grades of the same draft. Saving the original must remain
    # separate, and returning to Original must preserve every cue and layer ID.
    harmony = q('select[data-key="ai.rule"]')
    arc = q('[data-harmony="arc"]')
    source = q('[data-harmony="auto"]')
    expect(source).to_have_attribute("aria-pressed", "true")
    expect(q("#dir-colors [data-act^='aiScene:']")).to_have_count(8)
    arc.press("Enter")
    expect(arc).to_be_focused()
    expect(arc).to_have_attribute("aria-pressed", "true")
    expect(harmony).to_have_value("arc")
    changed = save("draftPrimary")
    assert changed["fixtures"] == draft["fixtures"]
    assert any(a["layers"][0]["colors"] != b["layers"][0]["colors"]
               for a, b in zip(draft["cues"], changed["cues"]))
    for version in [draft, changed]:
        ids = [item["id"] for cue in version["cues"] for item in [cue, *cue["layers"]]]
        assert len(set(ids)) == len(ids)
    assert [(c["time"], c["id"], [l["id"] for l in c["layers"]]) for c in draft["cues"]] == [
        (c["time"], c["id"], [l["id"] for l in c["layers"]]) for c in changed["cues"]]
    assert save("draftAlternative") == original
    for width in (1440, 320, 390):
        page.set_viewport_size({"width": width, "height": 850})
        if width <= 860:
            click("right")
        expect(source).to_be_visible()
        assert q("#dir-colors").evaluate("el=>[el,...el.querySelectorAll('button')].every(x=>x.scrollWidth<=x.clientWidth+1)")
        if os.environ.get("OA_SHOTS"):
            path = Path(os.environ["OA_SHOTS"])
            path.mkdir(exist_ok=True, parents=True)
            q("#dir-colors").screenshot(path=path / f"palettes-{width}.png")
        if width <= 860:
            click("closePanels")
    page.set_viewport_size({"width": 1440, "height": 900})
    harmony.select_option("triad")
    expect(q('.dir-compare [aria-pressed="true"]')).to_have_count(0)
    source.click()
    expect(harmony).to_have_value("auto")
    expect(source).to_have_attribute("aria-pressed", "true")
    assert save("draftPrimary") == draft
    print("Original, Color arc and Triadic passed. Exact draft restore, stable IDs and separate original.")
    for name in ["cues", "patch", "live", "loadAudio"]:
        click(name)
        expect(q("#director-handoff")).to_be_visible()
        page.keyboard.press("Escape")
        expect(q("#dialog")).to_be_hidden()
        mode("conduct")

    for name in ["new", "open", "showFiles", "programSources:cue", "importMvr:cad", "stackEdit"]:
        page.keyboard.press("/")
        q(f'#dialog [data-act="{name}"]:visible').first.click()
        q("#director-handoff [data-act=close]").click()
        mode("conduct")
    page.keyboard.press("/")
    q('#dialog [data-act="open"]').click()
    with page.expect_file_chooser() as picker:
        click("draftAlternative")
    picker.value.set_files([])
    mode("conduct")
    assert save("draftPrimary") == draft
    q("#transport .audio").click()
    click("nightfallGuide")
    expect(q("#director-handoff")).to_be_hidden()
    click("concert:touring")
    expect(q("#director-handoff")).to_be_visible()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 850})
        assert q("#dialog").evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
    page.keyboard.press("Escape")
    assert save("draftPrimary") == draft

    page.keyboard.press("/")
    click("exchange:native")
    click("draftPrimary")
    expect(q("#np-open")).to_be_visible()
    page.keyboard.press("Escape")
    mode("cues")
    assert save() == draft
    page.keyboard.press("Control+z")
    assert save() == original

    # The browser must leave the untouched score in place across a discard.
    q("nav [data-act=conduct]").click()
    click("aiHit")
    click("design")
    click("draftAlternative")
    mode("design")
    assert save() == original
    print("Touring rig passed. Draft export, original export, cancel, native exchange, undo and discard.")

    click("conduct")
    click("aiWrite")
    expect(q("#director-state .ready")).to_be_visible()
    second = save("draftPrimary")
    for keep in (False, True):
        page.keyboard.press("/")
        q("#sm-task").select_option("theatre")
        q('.sm-guide [data-act="stackEdit"]').click()
        expect(q("#director-handoff")).to_contain_text("Cue stack")
        if not keep:
            page.keyboard.press("Escape")
            mode("conduct")
            assert save("draftPrimary") == second
            continue
        click("draftPrimary")
        expect(q("#ce-list")).to_be_visible()
        q("#ce-close").click()
        expect(q("#dialog")).to_be_hidden()
        mode("cues")
        assert save() == second
        page.keyboard.press("Control+z")
        assert save() == original
    print("Guided cue stack preserved the Director draft through cancel, keep, editor close and undo.")

    # Choose a small rig and a generated WAV, then edit one generated cue on a phone.
    click("new")
    q('[data-template="strip120"]').click()
    q('[data-key="starting"]').select_option("file")
    with page.expect_file_chooser() as picker:
        click("create")
    picker.value.set_files(song)
    expect(q("#director-state .ready")).to_be_visible(timeout=30000)
    mode("conduct")
    # Simulate a second tab changing the stored original while the prompt is open.
    click("cues")
    page.evaluate("""() => {
        const key = Object.keys(localStorage).find(k=>k.startsWith('open-ambilight-studio-6') &&
            k.includes('nightfall') && k.includes('redrocks'))
        if (!key) throw Error('No rehearsal autosave')
        window.originalSaved = {key, text:localStorage.getItem(key)}
        localStorage.setItem(key, window.originalSaved.text + ' ')
    }""")
    click("draftPrimary")
    expect(q("#dialog .warn")).to_contain_text("Another tab")
    mode("conduct")
    page.keyboard.press("Escape")
    page.evaluate("() => localStorage.setItem(window.originalSaved.key, window.originalSaved.text)")
    click("cues")
    click("draftPrimary")
    mode("cues")
    kept = save()
    assert len(kept["fixtures"]) == 1 and kept["fixtures"][0]["ledCount"] == 120
    assert len(kept["cues"]) > 1 and kept["beatSha256"]
    page.set_viewport_size({"width": 390, "height": 844})
    click("editCue:1")
    mode("design")
    expect(q("#studio")).to_have_attribute("data-drawer", "right")
    slider = q('[data-key="layer.level"]')
    expect(slider).to_be_visible()
    slider.evaluate("""el => {
        el.value = el.value === '0.37' ? .61 : .37
        for (const type of ['input','change']) el.dispatchEvent(new Event(type,{bubbles:true}))
    }""")
    click("closePanels")
    edited = save()
    before = kept["cues"]
    after = edited["cues"]
    assert after[0] == before[0] and after[2:] == before[2:]
    assert after[1]["layers"][0]["level"] != before[1]["layers"][0]["level"]
    page.keyboard.press("Control+z")
    assert save() == kept
    print("120-pixel strip passed. Music file, keep, mobile cue edit and undo.")


if __name__ == "__main__":
    base = sys.argv[1].rstrip("/") + "/"
    origin = urlsplit(base)
    if origin.scheme not in ("http", "https") or origin.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise SystemExit("Use a loopback Studio URL.")
    errors = []

    def restrict(route):
        request = route.request
        if request.method not in ("GET", "HEAD"):
            errors.append(request.method)
            route.abort()
        elif urlsplit(request.url)[:2] == origin[:2]:
            route.continue_()
        else:
            route.abort()

    with TemporaryDirectory() as folder, sync_playwright() as pw:
        song = Path(folder) / "Rehearsal.wav"
        synthesize(song)
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(
                viewport={"width": 1440, "height": 900}, reduced_motion="reduce", service_workers="block"
            )
            page.route("**/*", restrict)
            page.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))
            page.on("pageerror", lambda e: errors.append(e.stack))
            page.set_default_timeout(15000)
            rehearse(page, base, song)
            assert not errors, errors
        finally:
            browser.close()
