"""Rehearse the packaged Nightfall recording in an isolated Chrome profile.
Run against a production build served on localhost or GitHub Pages.
"""
import json
import sys
from playwright.sync_api import expect, sync_playwright

base = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/").rstrip("/") + "/"
key = "open-ambilight-studio-6"
master = '[data-key="master"]'


def set_level(page, value):
    page.locator(master).evaluate(
        """(el, v) => { el.value = v; el.dispatchEvent(new Event('change', {bubbles:true})) }""", value
    )


def attach(page):
    page.click('[data-act="muteAudio"]')
    page.wait_for_function("window.starts.length > 0")
    start = page.evaluate("window.starts.at(-1)")
    assert abs(start["seconds"] - 182.72) < 0.002 and start["stereo"] == 2, start
    assert start["state"] == "running", start
    return start


def native_show(page):
    with page.expect_download() as download:
        page.keyboard.press("Control+s")
    return download.value.path().read_bytes()


def open_study(page, mix):
    page.click("#transport .audio")
    page.click('[data-act="nightfallGuide"]')
    target = page.locator(f'[data-act="concert:{mix}"]')
    if mix in {"base", "concert", "nightfall", "nightfall-original"}:
        expect(target).to_be_hidden()
        page.locator("#ng-archive > summary").click()
    target.click()


def check_showcase(page):
    expect(page.locator('#camera [data-act="highlights"]')).to_be_visible(timeout=25000)
    expect(page.locator('#camera [data-act="camera"]')).to_contain_text("Front view")
    expect(page.locator("#transport .audio")).to_contain_text("Showcase")
    expect(page.locator("#time")).to_have_text("00:00.00")


with sync_playwright() as pw:
    browser = pw.chromium.launch(
        channel="chrome", headless=True, args=["--mute-audio", "--autoplay-policy=user-gesture-required"]
    )
    ctx = browser.new_context()
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(25000)
    # Compare the entire show before either session can create an autosave.
    # Separate browser contexts also isolate IndexedDB and service workers.
    originals = []
    for suffix in ("", "?show=nightfall&mix=showcase"):
        first = browser.new_page(reduced_motion="reduce", service_workers="block")
        first.on("pageerror", lambda e: errors.append(e.stack))
        first.goto(base + suffix, wait_until="domcontentloaded")
        expect(first).to_have_url(base + suffix)
        check_showcase(first)
        originals.append(native_show(first))
        first.close()
    assert originals[0] == originals[1], "First-visit homepage and explicit Showcase exports differ"
    assert not errors, errors
    print("Fresh homepage and explicit Showcase have identical exports, labels, highlights and front views.")
    # Observe the real audio node, including the point at which the monitor joins.
    monitor = """window.starts = [];
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args) {
            window.starts.push({seconds:this.buffer.duration, stereo:this.buffer.numberOfChannels,
                                offset:args[1],state:this.context.state});
            return start.apply(this, args);
        };"""
    page.add_init_script(monitor)
    page.goto(base, wait_until="domcontentloaded")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "182.72")
    expect(page.locator("#status")).to_contain_text("400 fixtures")
    expect(page.locator(".clip")).to_have_count(32)
    page.wait_for_function("document.querySelector('#time').textContent > '00:00.25'")
    assert page.evaluate("window.starts.length") == 0
    assert attach(page)["offset"] > 0
    expect(page.locator("#sync")).to_contain_text("Nightfall · Showcase")
    highlights = page.locator('[data-act="highlights"]')
    highlights.click()
    expect(page.locator('.show-highlights > div')).to_have_count(6)
    page.click('[data-act="inspectMoment:7"]')
    expect(page.locator('#cue-now')).to_contain_text('Open water')
    expect(page.locator('#play')).to_have_attribute('title', 'Play (Space)')
    expect(page.locator('#time')).to_have_text("00:30.50")
    assert page.evaluate("window.starts.length") == 1
    highlights.click()
    page.click('[data-act="hearMoment:7"]')
    page.wait_for_function("window.starts.length === 2")
    start = page.evaluate("window.starts.at(-1)")
    assert abs(start["offset"] - (30.205045 - 8*60/128.01570325959983)) < .005, start
    expect(page.locator('#play')).to_have_attribute('title','Pause (Space)')
    page.click('[data-act="muteAudio"]')
    camera = page.locator('[data-act="camera"]')
    expect(camera).to_contain_text("Front view")
    page.click('[data-act="fullSong"]')
    page.wait_for_function("window.starts.length >= 3")
    assert page.evaluate("window.starts.at(-1).offset") == 0
    expect(camera).to_contain_text("Front view")
    camera.click()
    page.click('[data-act="concertCamera"]')
    expect(camera).to_contain_text("Concert camera")
    camera.click()
    page.click('[data-act="angle:0"]')
    expect(camera).to_contain_text("Front view")
    camera.click()
    page.click('[data-act="concertCamera"]')
    expect(camera).to_contain_text("Concert camera")
    page.locator("#scene").hover()
    page.mouse.wheel(0, -12)
    expect(camera).not_to_contain_text("Concert camera")
    camera.click()
    page.click('[data-act="concertCamera"]')
    expect(camera).to_contain_text("Concert camera")
    page.click("#play")
    set_level(page, 0.62)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(master)).to_have_value("0.62")
    expect(camera).to_contain_text("Front view")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "182.72")
    print("Front view, optional concert camera, full-song audio and root autosave passed.")

    page.emulate_media(reduced_motion="reduce")
    # A returning editor can start the showcase without replacing the homepage project.
    page.goto(base + "?show=nightfall&mix=touring&at=42", wait_until="domcontentloaded")
    expect(page.locator("#time")).to_have_text("00:42.00")
    expect(highlights).to_have_count(0)
    set_level(page, 0.63)
    page.click("#transport .audio")
    page.click('[data-act="concert:showcase"]')
    page.wait_for_url(base + "?show=nightfall&mix=showcase&at=0.000")
    expect(page.locator("#time")).to_have_text("00:00.00")
    expect(camera).to_contain_text("Front view")
    set_level(page, 0.64)
    with page.expect_download() as download:
        page.keyboard.press("Control+s")
    featured = json.loads(download.value.path().read_bytes())["cues"]
    assert len(featured) == 32 and featured[0]["pixels"]["target"] == "strip-ambient"
    assert page.evaluate("key => JSON.parse(localStorage[key]).master", key + "-nightfall-extended-touring") == 0.63
    page.goto(base, wait_until="domcontentloaded")
    expect(page.locator(master)).to_have_value("0.62")
    print("Showcase starts at zero and preserves Touring and workspace edits.")

    # A returning festival user may have edited the previous score on the homepage.
    old = browser.new_page(reduced_motion="reduce", service_workers="block")
    old.on("pageerror", lambda e: errors.append(e.stack))
    old.goto(base + "?show=nightfall&mix=touring", wait_until="domcontentloaded")
    set_level(old, 0.39)
    touring = native_show(old)
    previous = old.evaluate("""key => {
      localStorage[key+'-home-festival'] = localStorage[key+'-nightfall-extended-touring']
      localStorage[key+'-home-festival-running-order'] = 'preserve this order'
      return localStorage[key+'-home-festival']
    }""", key)
    old.goto(base, wait_until="domcontentloaded")
    check_showcase(old)
    assert native_show(old) == originals[0]
    set_level(old, 0.54)
    edited = native_show(old)
    switch = old.locator('#camera [data-act="switchHome"]')
    expect(switch).to_have_text("Resume saved show")
    switch.click()
    old.wait_for_url(base + "?show=workspace-festival")
    expect(old.locator(master)).to_have_value("0.39")
    expect(old.locator('#camera [data-act="highlights"]')).to_have_count(0)
    assert native_show(old) == touring
    expect(switch).to_have_text("Back to Studio")
    switch.click()
    old.wait_for_url(base)
    check_showcase(old)
    expect(old.locator(master)).to_have_value("0.54")
    assert native_show(old) == edited
    assert old.evaluate("key => localStorage[key+'-home-festival']", key) == previous
    assert old.evaluate("key => localStorage[key+'-home-festival-running-order']", key) == "preserve this order"
    old.close()
    print("Showcase edits, previous festival project and running order survived Resume and Back to Studio.")
    page.goto(base + "?show=nightfall-original", wait_until="domcontentloaded")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "120")
    set_level(page, 0.71)
    before = page.evaluate("key => localStorage[key]", key + "-nightfall")
    assert before
    page.goto(base + "?show=nightfall&at=119.8", wait_until="domcontentloaded")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "182.72")
    expect(page.locator("#status")).to_contain_text("400 fixtures")
    expect(page.locator("#play")).to_have_attribute("title", "Play (Space)")
    page.click("#play")
    start = attach(page)
    assert 119.79 < start["offset"] < 130, start
    expect(page.locator("#cue-now")).to_contain_text("Firebreak")
    page.click("#play")
    set_level(page, 0.65)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(master)).to_have_value("0.65")
    assert page.evaluate("key => localStorage[key]", key + "-nightfall") == before
    extended = page.evaluate("key => localStorage[key]", key + "-nightfall-extended")
    with page.expect_download() as download:
        page.keyboard.press("Control+s")
    assert json.loads(download.value.path().read_bytes())["cues"] == featured
    page.click("#play")
    expect(page.locator("#cue-now")).to_contain_text("Firebreak")
    page.click("#play")
    page.click('[data-act="conduct"]')
    expect(page.locator("#score-clips .clip")).to_have_count(32)
    accents = page.locator('[data-key="ai.accents"]')
    expect(accents).to_have_value("concert")
    for style in ["off", "detail", "concert"]:
        accents.select_option(style)
        expect(page.locator("#score-clips .clip")).to_have_count(32)
    page.click('[data-act="design"]')
    for mix, level in [("base", 0.58), ("concert", 0.74), ("counterpoint", 0.68), ("voices", 0.72)]:
        open_study(page, mix)
        page.wait_for_url(base + "?show=nightfall&mix=" + mix + "&at=*")
        expect(page.locator("#cue-now")).to_contain_text("Firebreak")
        set_level(page, level)
        # The ninth edited arrangement may now use a compressed local snapshot.
        page.reload(wait_until="domcontentloaded")
        expect(page.locator(master)).to_have_value(str(level))
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        saved_cues = json.loads(download.value.path().read_bytes())["cues"]
        layers = [l["name"] for c in saved_cues for l in c["layers"]]
        if mix == "voices":
            tracks = [c["pixelTracks"] for c in saved_cues]
            assert len(tracks) == 32 and all(len(row) == 2 for row in tracks)
            assert tracks[6][0]["speed"] == -50 and tracks[6][0]["pattern"] == "orbit"
            assert page.evaluate("k => localStorage[k]", key + "-nightfall-extended-counterpoint") == counterpoint
        elif mix == "counterpoint":
            counterpoint = page.evaluate("k => localStorage[k]", key + "-nightfall-extended-counterpoint")
            looks = [c["pixels"] for c in saved_cues]
            assert len(looks) == 32 and len({look["pattern"] for look in looks}) == 6
            assert looks[21]["level"] == 6 and looks[22]["level"] == 84
            assert all(look["target"] == "matrix" for look in looks)
            expect(page.locator("#status")).to_contain_text("400 fixtures")
        else:
            assert ("Bass · downstage" in layers) == (mix == "concert")
        assert page.evaluate("k => localStorage[k]", key + "-nightfall-extended") == extended
    open_study(page, "nightfall")
    page.wait_for_url(base + "?show=nightfall")
    expect(page.locator(master)).to_have_value("0.65")
    open_study(page, "nightfall-original")
    page.wait_for_url(base + "?show=nightfall-original")
    expect(page.locator(master)).to_have_value("0.71")
    print("400-fixture drop, reduced motion, Director and separate two-minute original passed.")

    page.goto(base + "?show=strip", wait_until="domcontentloaded")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "120")
    original = page.locator(".clip").all_text_contents()
    page.click("#transport .audio")
    page.click('[data-act="source:nightfall"]')
    expect(page.locator("#wave")).to_have_attribute("data-duration", "182.72")
    expect(page.locator("#status")).to_contain_text("120 pixels")
    assert page.locator(".clip").all_text_contents() == original
    attach(page)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#wave")).to_have_attribute("data-duration", "182.72")
    assert page.locator(".clip").all_text_contents() == original
    print("120-pixel strip preserved its own cues across the recording change and reload.")

    # Disconnect after installation. Use an unseen query to exercise navigation fallback.
    page.wait_for_function("!!navigator.serviceWorker.controller")
    ctx.set_offline(True)
    page.goto(base + "?show=nightfall&at=182.4", wait_until="domcontentloaded")
    expect(page.locator("#cue-now")).to_contain_text("Last pluck")
    expect(page.locator(master)).to_have_value("0.65")
    page.click("#play")
    attach(page)
    expect(page.locator("#cue-now")).to_contain_text("First light")
    assert not errors, errors
    print("Offline show, stereo monitor and loop through the end of the recording passed.")
    # Simulate a separate, returning visitor with the old synth as their
    # saved homepage. Keep the previous concert key independent as well.
    upgrade = browser.new_page(reduced_motion="reduce", service_workers="block")
    upgrade.add_init_script(monitor)
    upgrade.on("pageerror", lambda e: errors.append(e.stack))
    upgrade.goto(base + "?show=nightfall-original", wait_until="domcontentloaded")
    set_level(upgrade, 0.47)
    saved = upgrade.evaluate("""key => {
      const old = localStorage[key + '-nightfall'];
      localStorage[key] = old;
      localStorage[key + '-running-order'] = 'untouched';
      return old;
    }""", key)
    upgrade.goto(base, wait_until="domcontentloaded")
    expect(upgrade.locator("#wave")).to_have_attribute("data-duration", "182.72")
    expect(upgrade.locator(".clip")).to_have_count(32)
    expect(upgrade.locator('[data-act="camera"]')).not_to_contain_text("Concert camera")
    expect(upgrade.locator("#play")).to_have_attribute("title", "Play (Space)")
    upgrade.click("#play")
    attach(upgrade)
    upgrade.click("#play")
    set_level(upgrade, 0.53)
    upgrade.click('#camera [data-act="switchHome"]')
    upgrade.wait_for_url(base + "?show=workspace")
    expect(upgrade.locator(master)).to_have_value("0.47")
    expect(upgrade.locator("#wave")).to_have_attribute("data-duration", "120")
    assert upgrade.evaluate("k=>localStorage[k]", key) == saved
    assert upgrade.evaluate("k=>localStorage[k+'-running-order']", key) == "untouched"
    upgrade.click(".project")
    upgrade.click('#dialog [data-act="switchHome"]')
    upgrade.wait_for_url(base)
    expect(upgrade.locator(master)).to_have_value("0.53")
    assert not errors, errors
    print("Pre-upgrade save and running order preserved alongside the new homepage recording.")
    # Install a second, distinct save from the previous Nightfall release.
    upgrade.evaluate("""k => {
      const old = JSON.parse(localStorage[k]);
      old.master = 0.38;
      localStorage[k + '-home-extended'] = JSON.stringify(old);
    }""", key)
    upgrade.reload(wait_until="domcontentloaded")
    upgrade.click('#camera [data-act="switchHome"]')
    upgrade.wait_for_url(base + "?show=workspace-extended")
    expect(upgrade.locator(master)).to_have_value("0.38")
    upgrade.click('#camera [data-act="switchHome"]')
    upgrade.wait_for_url(base)
    upgrade.click(".project")
    upgrade.click('#dialog [data-act="switchHome:older"]')
    upgrade.wait_for_url(base + "?show=workspace")
    expect(upgrade.locator(master)).to_have_value("0.47")
    assert not errors, errors
    print("Both earlier workspaces remain accessible from the full concert.")
    browser.close()
