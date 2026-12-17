"""A/B score and take rehearsal in a muted, throwaway Chrome profile."""
import os
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright


def run(page, url):
    q = page.locator
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.set_default_timeout(20000)

    def shot(name, selector=".frame-review"):
        if folder := os.getenv("OA_SHOTS"):
            Path(folder).mkdir(parents=True, exist_ok=True)
            q(selector).screenshot(path=Path(folder) / (name + ".png"))

    def ready():
        expect(q("#fr-go")).to_be_enabled(timeout=20000)
        expect(q("#fr-dmx")).to_be_enabled()
        expect(q("#fr-message")).to_be_hidden()

    def at(seconds):
        q("#fr-scrub").fill(str(seconds))
        ready()

    def frames():
        return q("#fr-images canvas").evaluate_all("els => els.map(c => c.toDataURL())")

    def play():
        page.evaluate("""() => {
            window.seen = []
            window.watch?.disconnect()
            window.watch = new MutationObserver(() => {
              const node = document.getElementById('fr-images')
              if (node?.dataset.time) window.seen.push([node.dataset.time,performance.now()])
            })
            window.watch.observe(document.getElementById('fr-images'),{attributes:true,attributeFilter:['data-time']})
        }""")
        q("#fr-play").click()
        expect(q("#fr-play")).to_have_attribute("aria-pressed", "true")
        expect(q("#fr-go")).to_be_disabled()
        expect(q("#fr-dmx")).to_be_disabled()
        page.wait_for_function("seen.length >= 3")

    def inspect():
        q("#fr-play").click()
        ready()
        t = q("#fr-time").text_content()
        expect(q("#fr-images")).to_have_attribute("data-time", t)
        expect(q("#fr-play")).to_have_attribute("aria-pressed", "false")
        return t

    page.add_init_script("""window.tracks=[]
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args) {
        window.tracks.push({node:this, offset:args[1], speed:this.playbackRate.value})
        return start.apply(this,args)
      }""")
    page.goto(url.rstrip("/") + "/?show=nightfall&mix=showcase&panel=guide", wait_until="domcontentloaded")
    q('[data-compare="showcase"]').click()
    ready()
    expect(q("#fr-listen")).to_have_attribute("aria-pressed", "false")
    q("#fr-dmx").click()
    expect(q("#fc-channel-status")).to_contain_text("40,440", timeout=20000)
    q("#fc-channel-search").fill("U1.009")
    q("#fc-channel-list .mi-channel-row").first.click()
    expect(q("#fc-channel-detail")).to_contain_text("110")
    expect(q("#fc-channel-detail")).to_contain_text("139")
    shot("channel", ".frame-channels")
    with page.expect_download() as saved:
        q("#fc-channel-export").click()
    csv = saved.value.path().read_text(encoding="utf-8-sig")
    assert "Touring" in csv and "Showcase" in csv and "139" in csv
    q("#fc-close").click()
    at(29.85)
    q("#fr-in").click()
    at(30.65)
    q("#fr-out").click()
    q("#fr-rate").select_option("0.5")
    q("#fr-listen").click()
    expect(q("#fr-listen")).to_have_attribute("aria-pressed", "true")
    play()
    page.wait_for_function("seen.some(([t],i) => i>0 && t < seen[i-1][0])")
    times = page.evaluate("seen")
    assert all("00:29.850" <= time < "00:30.650" for time, _ in times), times
    assert any(time > "00:30.205" for time, _ in times)
    assert page.evaluate("tracks.length===1 && tracks[0].node.loop && Math.abs(tracks[0].speed-.5)<.001 && Math.abs(tracks[0].offset-29.85)<.01")
    print("400-fixture comparison, sampled frames per second",round((len(times)-1)*1000/(times[-1][1]-times[0][1]),1),flush=True)
    inspect()
    q("#fr-listen").click()
    q("#fr-reset").click()
    at(31)
    q("#fr-camera").select_option("rear")
    ready()
    back = frames()
    q("#fr-row").fill("36")
    q("#fr-row").press("Tab")
    ready()
    q("#fr-seat").fill("94")
    q("#fr-seat").press("Tab")
    ready()
    seat = frames()
    assert back != seat
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        assert q(".frame-review").evaluate("el => el.scrollWidth <= el.clientWidth + 1"), width
        if width in (390, 1440):
            shot("row36-" + str(width))
    q("#fr-playback").select_option("cue")
    ready()
    q("#fr-whole").click()
    play()
    position = inspect()
    held = frames()
    q("#fr-dmx").click()
    expect(q("#fc-channel-status")).to_contain_text("40 Hz", timeout=20000)
    expect(q(".frame-channels header")).to_contain_text(position)
    page.keyboard.press("Escape")
    expect(q(".frame-channels")).to_have_count(0)
    q("#fr-next").click()
    ready()
    q("#fr-back").click()
    ready()
    assert held == frames()
    q("#fr-camera").select_option("pixels")
    ready()
    q('#fr-modes [data-mode="diff"]').click()
    play()
    expect(q("#fr-images canvas")).to_have_count(1)
    q("#fr-camera").select_option("front")
    ready()
    expect(q("#fr-play")).to_have_attribute("aria-pressed", "false")
    q('#fr-modes [data-mode="pair"]').click()
    q("#fr-playback").select_option("start")
    at(1)
    play()
    q("#fr-close").click()
    expect(q(".frame-review")).to_have_count(0)
    expect(q(".nightfall-guide")).to_be_visible()
    expect(q("#time")).to_have_text("00:00.00")
    assert not errors, errors
    print("Paused channel readback, audio loop, camera, replay seek, stale response and close checks passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        run(browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce"), sys.argv[1])
        browser.close()
