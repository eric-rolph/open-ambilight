"""Play the published film in isolated Chrome. Run after staging the release MP4 in dist/film."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check(browser, base, folder):
    context = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block",
                                  reduced_motion="reduce", locale="en-US")
    page = context.new_page()
    log = []
    errors = []
    context.on("page", lambda p: p.on("pageerror", lambda e: errors.append(str(e))))
    page.on("pageerror", lambda e: errors.append(str(e)))
    context.on("request", lambda req: log.append(req.url))
    page.goto(base, wait_until="domcontentloaded")
    link = page.locator(".watch-film")
    expect(link).to_be_visible(timeout=45000)
    assert not any("/film/" in entry for entry in log)
    for width in (320, 390, 820, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        page.evaluate("() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))")
        for selector in (".watch-film", '[data-act="highlights"]', '[data-act="fullSong"]'):
            page.locator(selector).click(trial=True)
            assert page.locator(selector).evaluate("""el => {
              const r = el.getBoundingClientRect();
              return r.left >= 0 && r.right <= innerWidth && [0.15, .5, .85].every(x =>
                el.contains(document.elementFromPoint(r.left+x*r.width,r.top+r.height/2)));
            }"""), (selector, width)
    page.screenshot(path=folder / "home.png")
    with context.expect_page() as opened:
        link.click()
    film = opened.value
    film.wait_for_load_state("load")
    film.set_default_timeout(45000)
    assert film.url == base + "showcase.html"
    q = film.locator
    expect(q("#chapters button")).to_have_count(22)
    expect(q("#warning")).to_be_visible()
    assert not any(entry.endswith(".mp4") for entry in log), "MP4 downloaded before play"
    for width in (320, 390, 820, 1024, 1440):
        film.set_viewport_size({"width": width, "height": 900})
        assert film.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        if width in (390, 1440):
            film.screenshot(path=folder / f"film-{width}.png")
    q("#start").click()
    film.wait_for_function("document.querySelector('video').currentTime > .3")
    video = q("video")
    w, h, duration = video.evaluate("v => [v.videoWidth, v.videoHeight, v.duration]")
    assert (w, h) == (1920, 1080) and abs(duration - 182.733) < .06, (w, h, duration)
    video.evaluate("v => v.textTracks[0].mode = 'showing'")
    film.wait_for_function("document.querySelector('video').textTracks[0].cues?.length === 49")
    q("#chapters button").nth(9).click()
    film.wait_for_function("""() => {
        const v=document.querySelector('video');
        return v.currentTime >= 92.7 && v.currentTime < 100 && !v.paused && !v.seeking && v.readyState >= 2;
    }""")
    expect(q("#chapters [aria-current]")).to_contain_text("Direct the AI")
    film.screenshot(path=folder / "playing.png")
    q("#chapters button").last.click()
    film.wait_for_function("document.querySelector('video').currentTime > 172.9 && !document.querySelector('video').seeking")
    video.evaluate("v => v.pause()")
    film.goto(base + "showcase.html#t=60.2")
    film.wait_for_function("Math.abs(document.querySelector('video').currentTime - 60.2) < .05")
    expect(q("#chapters [aria-current]")).to_contain_text("Pin a shot")
    assert video.evaluate("v => v.paused")
    assert page.url == base
    expect(page.locator("#play")).to_have_attribute("title", "Play (Space)")
    page.bring_to_front()
    page.locator("button.project").first.click()
    expect(page.locator(".sm-film")).to_be_visible()
    assert page.locator(".sm-film").evaluate("a => a.href") == base + "showcase.html"
    assert not errors, errors
    print("PASS", base, w, h, duration, "22 chapters, 49 captions, seek, new tab, project menu, Studio paused")
    context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    root = args.url.rstrip("/") + "/"
    if not __debug__ or (root != "https://eric-rolph.github.io/open-ambilight/" and
                         urlsplit(root).hostname not in ("127.0.0.1", "localhost", "::1")):
        parser.error("Use a local preview or the official site with assertions enabled.")
    args.folder.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            check(chrome, root, args.folder)
        finally:
            chrome.close()
