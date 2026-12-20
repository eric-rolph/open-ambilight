"""Check presentation-only notes in a fresh, silent Chrome session with no hardware access.

python -B scripts/smoke_direction_caption.py http://127.0.0.1:5264/
"""
import argparse
import json
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def exercise(page, base):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route_web_socket("**/*", lambda ws: errors.append(ws.url))
    page.route("**/*", lambda route: route.continue_() if (
        route.request.method == "GET" and route.request.url.startswith(base) and
        "/api/" not in route.request.url) else route.abort())
    q = page.locator
    caption = q("#director-caption")
    camera = q('#camera [data-act="camera"]')
    toggle = q('#dialog [data-act="toggleCaption"]')
    page.goto(base + "?show=nightfall&mix=showcase&paused=1&at=0", wait_until="domcontentloaded")
    expect(q("#camera .show-transport")).to_be_visible(timeout=45000)
    expect(caption.locator(".dc-title")).to_contain_text("Act I ·")
    expect(caption.locator(".dc-eyebrow")).to_have_count(0)
    expect(camera).to_contain_text("Front view")

    def project():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    original = project()
    for width in (320, 390, 820, 1080, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        caption.locator(".dc-close").click(trial=True)
        assert caption.evaluate("""el => {
            const r = el.getBoundingClientRect();
            const controls = document.querySelector('#camera .show-transport').getBoundingClientRect();
            const stage = document.querySelector('#stage').getBoundingClientRect();
            return r.left >= stage.left && r.right <= stage.right && r.bottom <= controls.top
                && el.scrollWidth <= el.clientWidth + 1;
        }"""), width

    caption.locator(".dc-close").click()
    expect(caption).to_be_hidden()
    q('[data-act="highlights"]').click()
    q('[data-act="inspectMoment:7"]').click()
    expect(caption).to_be_hidden()
    camera.click()
    expect(toggle).to_have_text("Show direction notes")
    toggle.press("Enter")
    expect(caption).to_be_visible()
    expect(caption.locator(".dc-title")).to_contain_text("Act II ·")
    expect(caption.locator(".dc-eyebrow")).to_have_count(0)
    camera.click()
    expect(toggle).to_have_text("Hide direction notes")
    toggle.click()
    expect(caption).to_be_hidden()
    camera.click()
    toggle.click()
    expect(caption).to_be_visible()
    expect(camera).to_contain_text("Front view")
    expect(q("#play")).to_have_attribute("title", "Play (Space)")
    assert project() == original, "Toggling notes modified the saved show"

    def load(notes, name):
        original["name"] = name
        for cue in original["cues"]:
            cue["notes"] = notes
        q("button.project").first.click()
        with page.expect_file_chooser() as picker:
            q("#dialog [data-act=open]").click()
        picker.value.set_files(dict(name="Caption.show.json", mimeType="application/json",
                                    buffer=json.dumps(original).encode()))
        expect(q("button.project span").first).to_have_text(name)

    load("AI Stage Direction · Copper sweep", "AI note")
    expect(caption.locator(".dc-eyebrow")).to_have_text("AI")
    expect(caption.locator(".dc-body")).to_have_text("Copper sweep")
    load("Crew call\nAI Stage Direction · Older draft\nAI Stage Direction · Blue & <gold>", "Updated note")
    expect(caption.locator(".dc-body")).to_have_text("Blue & <gold>")
    expect(caption).not_to_contain_text("Crew call")
    load("Crew only", "Unmarked note")
    expect(caption).to_be_hidden()
    camera.click()
    expect(toggle).to_have_count(0)
    assert not errors, errors
    print("PASS · stage notes, 5 widths, keyboard restore, unchanged show, authored and AI note handling")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site")
    args = parser.parse_args()
    root = args.site.rstrip("/") + "/"
    url = urlsplit(root)
    if (not __debug__ or url.scheme not in ("http", "https") or url.query or url.fragment
            or (root != "https://eric-rolph.github.io/open-ambilight/"
                and url.hostname not in ("127.0.0.1", "localhost", "::1"))):
        parser.error("Use a loopback preview or the official site with assertions enabled.")
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            exercise(chrome.new_page(viewport={"width": 1440, "height": 900}, service_workers="block",
                                     reduced_motion="reduce", locale="en-US"), root)
        finally:
            chrome.close()
