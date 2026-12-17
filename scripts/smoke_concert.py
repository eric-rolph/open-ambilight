"""Exercise both Studio demos in isolated, muted Chrome.

python scripts/smoke_concert.py http://127.0.0.1:5191/
Add --online to exercise the live SoundCloud widget, or --recording FILE for Web Audio.
"""

import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("base", nargs="?", default="http://127.0.0.1:5191/")
source = parser.add_mutually_exclusive_group()
source.add_argument("--online", action="store_true")
source.add_argument("--recording", type=Path)
args = parser.parse_args()
base = args.base.rstrip("/") + "/"
project = "open-ambilight-studio-6"


def run(page):
    errors, requests = [], []
    def report(error):
        # A seek can cancel SoundCloud's in-flight media request inside its frame.
        if error.name == "AbortError" and "https://widget.sndcdn.com/widget-" in error.stack:
            print("SoundCloud cancelled an in-flight request.")
            return
        errors.append(error.stack)

    page.on("pageerror", report)
    page.on("request", lambda request: requests.append(request.url))
    page.set_default_timeout(16000)
    if not args.online:
        page.route("https://w.soundcloud.com/**", lambda route: route.abort())
    page.goto(base, wait_until="domcontentloaded")
    page.click("#transport .audio")
    demos = page.locator(".concert-choices button")
    expect(demos).to_have_count(2)
    expect(demos.first).to_have_attribute("data-act", "concert:showcase")
    expect(demos.first).to_contain_text("Nightfall")
    expect(demos.last).to_have_attribute("data-act", "concert:who-else")
    expect(demos.last).to_contain_text("Who Else Did You Tell")
    demos.last.click()
    page.wait_for_url(base + "?show=who-else")
    expect(page.locator(".concert-warning")).to_contain_text("flashing strobes")
    expect(page.locator(".output")).to_have_text("Preview")
    assert not any("soundcloud.com" in u for u in requests)
    expect(page.locator("#time")).to_have_text("00:00.00")
    if args.online:
        page.click("#concert-play")
        page.wait_for_selector("#concert-player iframe", state="attached")
    elif args.recording:
        page.set_input_files("#concert-file", args.recording)
    else:
        # Simulate both a bad relink and a blocked player. The preview must
        # keep its own score and never fall through to Nightfall.
        page.set_input_files(
            "#concert-file", {"name": "bad.wav", "mimeType": "audio/wav", "buffer": b"bad"}
        )
        expect(page.locator("#concert-state")).to_contain_text("playable")
        page.click("#concert-play")
        page.click("#concert-silent")
    expect(page.locator("dialog[open]")).to_have_count(0)
    page.wait_for_function("document.querySelector('#time').textContent > '00:00.30'")
    expect(page.locator("#concert-player iframe")).to_have_count(int(args.online))
    page.click("#play")
    expect(page.locator("#play")).to_have_attribute("title", "Play (Space)")
    if args.online:
        page.click("#camera [popovertarget=concert-player]")
        expect(page.locator("#concert-player iframe")).to_be_visible()
        page.click("#concert-player button")
        for level in [0, 100]:
            page.click('[data-act="muteAudio"]')
            measured = page.evaluate(
                """() => new Promise(resolve => {
                    const widget = document.querySelector('#concert-player iframe').contentWindow;
                    function read(e) {
                        if (e.origin !== 'https://w.soundcloud.com' || e.source !== widget) return;
                        const message = JSON.parse(e.data);
                        if (message.method !== 'getVolume') return;
                        removeEventListener('message', read);
                        resolve(message.value);
                    }
                    addEventListener('message', read);
                    widget.postMessage(JSON.stringify({method:'getVolume', value:null}), 'https://w.soundcloud.com');
                    setTimeout(() => resolve(-1), 3000);
                })"""
            )
            assert measured == level, (measured, level)
    wave = page.locator("#wave").bounding_box()

    def scrub(to):
        page.mouse.click(wave["x"] + to * wave["width"], wave["y"] + 4)

    scrub(0.5)
    page.wait_for_function("document.querySelector('#time').textContent.startsWith('01:43')")
    page.wait_for_timeout(350)
    expect(page.locator("#play")).to_have_attribute("title", "Play (Space)")
    assert page.locator("#time").text_content().startswith("01:43")
    page.keyboard.press("Space")
    page.wait_for_function("document.querySelector('#time').textContent.startsWith('01:44')")
    scrub(0.995)
    page.wait_for_function("document.querySelector('#time').textContent.startsWith('03:27.1')")
    expect(page.locator("#play")).to_have_attribute("title", "Play (Space)")
    page.click("#play")
    page.wait_for_function("document.querySelector('#time').textContent.startsWith('00:01')")
    page.click("#play")
    page.locator('[data-key="master"]').evaluate(
        """e => {
            e.value = 0.68;
            e.dispatchEvent(new Event('change', {bubbles: true}));
        }"""
    )
    assert page.evaluate("key => JSON.parse(localStorage[key]).master", project + "-who-else") == 0.68
    assert page.evaluate("key => localStorage.getItem(key)", project) is None
    page.set_viewport_size({"width": 390, "height": 800})
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#concert-play")).to_be_visible()
    expect(page.locator('[data-key="master"]')).to_have_value("0.68")
    page.click("#concert-silent")
    page.click("#transport .audio")
    page.click('[data-act="concert:showcase"]')
    page.wait_for_url(base + "?show=nightfall&mix=showcase&at=0.000")
    expect(page.locator("#time")).to_have_text("00:00.00")
    expect(page.locator("#transport .time small")).to_contain_text("03:02")
    expect(page.locator("#concert-player")).to_have_count(0)
    assert not errors, errors
    print("Concert preview, pause, seek, end, replay, separate autosave and mobile switch passed.")


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    try:
        run(browser.new_page(service_workers="block", reduced_motion="reduce"))
    finally:
        browser.close()
