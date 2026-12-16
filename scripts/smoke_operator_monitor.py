"""Exercise the read-only Studio popup, including a deliberate loss of desktop frames."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(page, site, output):
    errors = []
    page.set_default_timeout(18000)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def local(route):
        req = route.request
        if req.method not in ("GET", "HEAD"):
            errors.append(req.method + " " + req.url)
        if req.method in ("GET", "HEAD") and req.url.startswith(site):
            route.continue_()
        else:
            route.abort()

    # Stop new animation frames in the desk only. Leave monitor timers, browser
    # clocks and the network alone, so a stale operator feed must expire on its own.
    page.route("**/*", local)
    page.add_init_script("""
        const frame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = cb => {
            if (!window.skipDeskFrames) return frame(cb);
            (window.pendingDeskFrames ??= []).push(cb);
            return -1;
        };
    """)
    page.goto(site + "?show=nightfall&mix=redrocks&at=42", wait_until="domcontentloaded", timeout=60000)
    q = page.locator
    q("#play").wait_for()
    if q("#play").get_attribute("title").startswith("Pause"):
        q("#play").click()

    def find(query):
        q("#top .find-tools").click()
        field = q(".sm-search input")
        field.fill(query)
        field.press("Enter")

    def launch():
        with page.expect_popup() as opened:
            find("second screen")
        popup = opened.value
        popup.on("pageerror", lambda error: errors.append(str(error)))
        expect(popup.locator("#board")).to_be_visible(timeout=10000)
        assert popup.evaluate("window.opener === null")
        assert popup.url == "about:blank"
        expect(popup.locator("input, select, audio, video, button, a, iframe, script")).to_have_count(0)
        return popup

    monitor = launch()
    m = monitor.locator
    expect(m("#show")).to_contain_text("Nightfall")
    expect(m("#output")).to_have_text("Preview")
    expect(m("#transport")).to_have_text("Paused")
    for width, height in [(320, 640), (390, 844), (780, 420), (1920, 1080), (1000, 700)]:
        monitor.set_viewport_size({"width": width, "height": height})
        assert m("#board").evaluate("e => e.scrollWidth <= innerWidth && e.scrollHeight <= innerHeight + 1"), width
        for selector in ("#cue", "#until", "#next", "#source"):
            expect(m(selector)).to_be_in_viewport(ratio=0.98)
        if output:
            monitor.screenshot(path=output / f"monitor-{width}.png")

    find("cue monitor")
    expect(q("#dialog")).to_be_hidden()
    assert len(page.context.pages) == 2
    find("cue 7")
    expect(m("#cue")).to_contain_text("Open water")
    expect(m("#transport")).to_have_text("Cue held")
    expect(m("#until")).to_have_text("Manual GO")
    q('#top [data-act="black"]').click()
    expect(m("#black")).to_be_visible()
    q('#top [data-act="black"]').click()
    expect(m("#black")).to_be_hidden()
    q('.transport [data-act="next"]').click()
    expect(m("#cue")).to_contain_text("08")
    print("Nightfall, five display sizes, one read-only monitor, cue search, hold and blackout passed.")

    page.evaluate("window.skipDeskFrames = true")
    expect(m("#warningTitle")).to_contain_text("delayed", timeout=4500)
    expect(m("#board")).to_be_hidden()
    expect(m("#warningTitle")).to_contain_text("disconnected", timeout=6000)
    if output:
        monitor.screenshot(path=output / "disconnected.png")
    page.evaluate("""() => {
        window.skipDeskFrames = false;
        for (const cb of window.pendingDeskFrames.splice(0)) requestAnimationFrame(cb);
    }""")
    expect(m("#board")).to_be_visible()
    expect(m("#warning")).to_be_hidden()
    expect(m("#cue")).to_contain_text("08")
    print("Missing display updates, disconnection warning and recovery passed.")

    # Cue stack playback must win over music timing when a stack is active.
    q('#top nav [data-act="live"]').click()
    q('[data-act="stackStart"]:visible').first.click()
    expect(m("#state")).to_contain_text("Live stack")
    expect(m("#transport")).to_have_text("Ready for GO")
    page.keyboard.press("g")
    expect(m("#transport")).not_to_have_text("Ready for GO")
    page.keyboard.press("h")
    expect(m("#transport")).to_have_text("Stack paused")
    if output:
        monitor.screenshot(path=output / "stack.png")
    monitor.close()
    q('[data-act="stackExit"]:visible').first.click()
    with page.expect_popup() as opened:
        q('[data-act="monitor"]:visible').first.click()
    expect(opened.value.locator("#cue")).to_be_visible()
    with opened.value.expect_event("close", timeout=5000):
        page.goto("about:blank")
    assert opened.value.is_closed()
    assert not errors, errors
    print("Stack GO, pause, monitor close, reopen and cleanup on leaving Studio passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", nargs="?", default="http://127.0.0.1:5252/")
    parser.add_argument("--output", type=Path, help="Optional directory for local screenshots")
    args = parser.parse_args()
    site = args.site.rstrip("/") + "/"
    if not __debug__ or urlsplit(site).hostname not in ("localhost", "127.0.0.1", "::1"):
        parser.error("Use a loopback Studio URL and enable assertions.")
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            run(browser.new_page(service_workers="block", viewport={"width": 1440, "height": 900}), site, args.output)
        finally:
            browser.close()
