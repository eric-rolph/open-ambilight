"""Exercise local A/B previews and recovery, including an untrusted browser store."""
import json
import sys
from playwright.sync_api import sync_playwright, expect

url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5284/"
key = "open-ambilight-studio-6"


def exercise(browser):
    page = browser.new_page(viewport={"width": 1440, "height": 910}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.goto(url, wait_until="domcontentloaded")
    q = page.locator

    def enter():
        expect(q("#status")).to_contain_text("400 fixtures", timeout=20000)
        page.keyboard.press("Control+k")
        expect(q("#sa-light-words")).to_be_visible()

    def request(words):
        q("#sa-light-words").fill(words)
        q("#sa-light-words").press("Control+Enter")

    def save(name):
        if q("#sa-shelf").is_hidden():
            q("#sa-versions").click()
        q("#sa-name").fill(name)
        q("#sa-name").press("Enter")
        expect(q("#sa-storage")).to_contain_text("Saved")

    enter()
    lines, compare = q("#sa-lines"), q("#sa-compare")
    prompt = "Make the first drop glacier blue with 70% motion"
    request(prompt)
    first = lines.input_value()
    save("Glacier")
    request("Make it ember with 30% motion")
    second = lines.input_value()
    save("Ember")
    q("#sa-name").fill("Ember")
    q("#sa-keep").click()
    expect(q("#sa-storage")).to_contain_text("already in use")
    expect(q("[data-load]")).to_have_count(2)
    q("#sa-handoff summary").click()
    with page.expect_download() as transfer:
        q("#sa-send").click()
    packet = transfer.value.path().read_bytes()
    assert prompt.encode() not in packet
    assert len(json.loads(packet)["versions"]) == 2
    q("#sa-handoff summary").click()
    q("#sa-hide-shelf").click()
    q("#sa-scrub").evaluate("el=>{el.value='.72';el.dispatchEvent(new Event('input'))}")
    expect(q("#sa-play")).to_have_attribute("aria-label", "Play preview")
    page.wait_for_timeout(350)
    at = q("#sa-time").inner_text()
    for name, steps in [("Glacier", first), ("Ember", second)]:
        compare.select_option(name)
        expect(lines).to_have_value(steps)
        expect(q("#sa-cue")).to_have_value("6")
        expect(q("#sa-target-info")).to_contain_text(name)
        page.wait_for_timeout(200)
        expect(q("#sa-time")).to_have_text(at)
        expect(q("#sa-play")).to_have_attribute("aria-label", "Play preview")
    q("#sa-restore").click()
    expect(lines).to_have_value(first)
    assert not page.evaluate("k=>localStorage.getItem(k)", key)
    assert prompt not in page.evaluate("JSON.stringify(sessionStorage)")
    page.keyboard.press("Escape")
    expect(q("#dialog")).to_be_hidden()
    page.reload(wait_until="domcontentloaded")
    enter()
    expect(lines).to_have_value("")
    expect(q("#sa-apply")).to_be_disabled()
    q("#sa-resume").click()
    expect(lines).to_have_value(first)
    q("#sa-redo").click()
    expect(lines).to_have_value(second)
    request("Make it 20% dimmer")
    assert lines.input_value().endswith("cue 7 arc level 78")
    q("#sa-exit").click()
    enter()
    q("#sa-resume").click()
    assert lines.input_value().endswith("cue 7 arc level 78")
    q("#sa-cancel").click()
    print("Two named looks at the same time, duplicate prevention, draft undo, reload and redo passed.")

    page.locator(".clip[data-cue='4']").first.click()
    enter()
    expect(q("#sa-reference strong")).to_contain_text("Cue 5 ")
    expect(q("#sa-recovery")).to_be_hidden()
    lines.fill("cue current rename Mockingbird")
    q("#sa-review").click()
    save("Rename")
    q("#sa-cancel").click()
    page.locator(".clip[data-cue='1']").first.click()
    enter()
    expect(q("#sa-reference strong")).to_contain_text("Cue 2 ")
    compare.select_option("Rename")
    expect(q("#sa-reference strong")).to_contain_text("Cue 5 ")
    expect(q("#sa-cue")).to_have_value("4")
    q("#sa-restore").click()
    expect(q("#sa-reference strong")).to_contain_text("Cue 2 ")
    q("#sa-redo").click()
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    cues = page.evaluate("k=>JSON.parse(localStorage[k]).cues.map(c=>c.name)", key)
    assert cues[4] == "Mockingbird" and cues[1] != "Mockingbird"
    enter()
    q("#sa-versions").click()
    expect(q("[data-load]:disabled")).to_have_count(3)
    expect(compare).to_be_hidden()
    with page.expect_download() as download:
        q("[data-export]").first.click()
    assert download.value.path().read_text() == "cue current rename Mockingbird"
    q("#sa-cancel").click()
    q("#undo").click()
    enter()
    expect(q("#sa-compare option")).to_have_count(4)
    expect(q("#sa-recovery")).to_be_hidden()
    lines.fill("cue 2 remove")
    q("#sa-review").click()
    q("#sa-ack").check()
    save("Cut")
    compare.select_option("Glacier")
    compare.select_option("Cut")
    expect(q("#sa-ack")).not_to_be_checked()
    expect(q("#sa-apply")).to_be_disabled()
    if q("#sa-shelf").is_hidden():
        q("#sa-versions").click()
    q("[data-remove]").first.click()
    q("[data-confirm]").click()
    expect(q("[data-load]")).to_have_count(3)
    for width in (1440, 1024, 761, 760, 375, 320):
        page.set_viewport_size({"width": width, "height": 850})
        for sel in (".sa-view", "#sa-mix", ".sa-scroll", "#sa-shelf"):
            assert q(sel).evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (width, sel)
    assert not errors, errors
    print("Original target, Apply, Undo, stale version export, protection reset, deletion and mobile sizes passed.")
    page.close()

    page = browser.new_page(viewport={"width": 1280, "height": 820}, reduced_motion="reduce",
                            service_workers="block")
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.goto(url, wait_until="domcontentloaded")
    q = page.locator
    enter()
    q("#sa-versions").click()
    q("#sa-handoff summary").click()
    expect(q("#sa-receive")).to_be_enabled()

    def send(payload):
        q("#sa-packet").set_input_files({"name": "tour.versions.json", "mimeType": "application/json",
                                         "buffer": payload})

    damaged = json.loads(packet)
    damaged["versions"][-1]["draft"]["text"] = "unknown command"
    send(json.dumps(damaged).encode())
    expect(q("#sa-transfer-status")).to_contain_text("Unknown command")
    expect(q("[data-load]")).to_have_count(0)
    send(packet)
    expect(q("#sa-transfer-status")).to_contain_text("Imported 2")
    expect(q("#sa-apply")).to_be_disabled()
    expect(q("[data-load]")).to_have_count(2)
    send(json.dumps(json.loads(packet), indent=4).encode())
    expect(q("#sa-transfer-status")).to_contain_text("already match")
    q("#sa-compare").select_option("Ember")
    expect(q("#sa-lines")).to_have_value(second)
    request("Make it 20% dimmer")
    assert q("#sa-lines").input_value().endswith("cue 7 arc level 78")
    page.evaluate("k=>localStorage.setItem(k,'updated in another tab')", key)
    q("#sa-apply").click()
    expect(q("#sa-error")).to_contain_text("Another tab")
    assert page.evaluate("k=>localStorage.getItem(k)", key) == "updated in another tab"
    assert not errors, errors
    print("Transfer to a clean browser, all-or-nothing import, duplicate handling and cross-tab conflict passed.")
    page.close()

    page = browser.new_page(viewport={"width": 1180, "height": 820}, reduced_motion="reduce",
                            service_workers="block")
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.add_init_script("""for(const key of ['indexedDB', 'sessionStorage']){
        Object.defineProperty(window, key, {get(){throw new DOMException('Disabled', 'SecurityError')}})
    }""")
    page.goto(url, wait_until="domcontentloaded")
    q = page.locator
    enter()
    request(prompt)
    q("#sa-versions").click()
    expect(q("#sa-keep")).to_be_disabled()
    expect(q("#sa-storage")).to_contain_text("unavailable")
    expect(q("#sa-saved-state")).to_have_text("Save steps to keep")
    with page.expect_download() as fallback:
        q("#sa-download").click()
    assert fallback.value.path().read_text() == first
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    assert page.evaluate("k=>JSON.parse(localStorage[k]).cues[6].arc.motion", key) == 70
    assert not errors, errors
    print("Blocked draft storage preserves preview, steps download and show autosave.")
    page.close()


with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    exercise(chrome)
    chrome.close()
