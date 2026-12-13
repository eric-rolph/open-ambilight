"""Exercise the built site's music file and actual Chrome tab audio paths.

Use a temporary localhost site, a 128 BPM synthetic performance and a clean
headless Chrome session. No microphone, user tabs, model, network or lighting
output is needed. Install Python Playwright and Chrome before running.
"""

from array import array
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from math import exp, pi, sin
from pathlib import Path
import sys
import tempfile
import threading
import wave

from playwright.sync_api import sync_playwright, expect

DIST = Path(__file__).resolve().parents[1] / "dist"
RATE, BPM, PICKUP = 12000, 128, 0.183
BEAT = 60 / BPM
RELEASES = [PICKUP + n * BEAT for n in (32, 80)]


def synthesize(path):
    """A pickup, two builds and a beat of silence before each bass return."""
    samples = array("h")
    for i in range(round((PICKUP + 112 * BEAT) * RATE)):
        t = i / RATE - PICKUP
        beats = t / BEAT
        k = beats % 48
        age = beats % 1 * BEAT
        peak = k >= 32 and beats < 96
        value = 0.046 * sin(2 * pi * t * (330 if peak else 440))
        if peak or (4 <= k < 20 and beats < 96):
            phase = 57 * age + 0.85 * (1 - exp(-130 * age))
            value += (0.84 if peak else 0.35) * sin(2 * pi * phase) * exp(-14 * age)
        if 20 <= k < 31:
            value += 0.15 * (k - 20) / 11 * sin(2 * pi * 3083 * t) * exp(-4 * (k * 4 % 1))
        samples.append(0 if t < 0 or 31 <= k < 32 else int(32767 * value))
    if sys.byteorder == "big":
        samples.byteswap()
    with wave.open(str(path), "wb") as output:
        output.setparams((1, 2, RATE, len(samples), "NONE", ""))
        output.writeframes(samples.tobytes())


class QuietServer(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(site, song):
    with sync_playwright() as pw:
        # Chrome's usual --mute-audio also silences tab capture. Route physical
        # output to the silent sink while keeping Chrome's audio graph active.
        browser = pw.chromium.launch(
            channel="chrome", headless=True, ignore_default_args=["--mute-audio"],
            args=["--disable-audio-output", "--autoplay-policy=no-user-gesture-required",
                  "--auto-select-tab-capture-source-by-title=Studio generated signal"],
        )
        context = browser.new_context(viewport={"width": 1500, "height": 940})
        source = context.new_page()
        source.set_content('<title>Studio generated signal</title><input type="file"><audio></audio>')
        source.locator("input").set_input_files(song)
        source.evaluate("""() => {
          const media=document.querySelector('audio')
          media.src=URL.createObjectURL(document.querySelector('input').files[0])
          return media.play()
        }""")
        page = context.new_page()
        page.set_default_timeout(9000)
        errors, external = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: None if r.url.startswith((site, "blob:", "data:")) else external.append(r.url))

        def button(action):
            return page.locator(f'[data-act="{action}"]:visible').first

        def keep():
            button("aiTake").click()
            expect(page.locator(".cues")).to_be_visible()
            return page.evaluate("JSON.parse(localStorage.getItem('open-ambilight-studio-6'))")

        def releases(show):
            return [c["time"] for c in show["cues"] if c["notes"].startswith(("Drop", "Climax"))]

        page.goto(site + "#director", wait_until="networkidle")
        button("source:system").click()
        # Chrome may focus the shared tab. Restore Studio's real-time loop.
        page.bring_to_front()
        expect(page.locator("#sync")).to_contain_text("Listening")
        page.bring_to_front()
        expect(page.locator("#score-clips")).to_contain_text("Drop", timeout=19500)
        playback = source.locator("audio").evaluate("m => m.currentTime")
        assert abs(playback - RELEASES[0]) < 1.5, ("Premature or late live hit", playback)
        page.keyboard.press("p")
        expect(button("palettesTake")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.locator("#score-clips")).to_contain_text("Drop")
        page.keyboard.press("p")
        button("palettesTake").click()
        expect(page.locator("#lp-list")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.locator(".cues")).to_be_visible()
        live = page.evaluate("JSON.parse(localStorage.getItem('open-ambilight-studio-6'))")
        assert len(releases(live)) == 1
        print("Live tab capture and cue recording OK.", [c["notes"].split(" ")[0] for c in live["cues"]])
        source.close()
        with page.expect_file_chooser() as chooser:
            button("loadAudio").click()
        chooser.value.set_files(song)
        expect(page.locator("#director-state .ready")).to_be_visible()
        mapped = keep()
        hits = releases(mapped)
        print("File scan", mapped["bpm"], "BPM,", len(mapped["cues"]), "cues, bass returns", hits)
        assert abs(mapped["bpm"] - BPM) < 1
        assert len(hits) == 2 and all(abs(a - b) < 0.08 for a, b in zip(hits, RELEASES))
        button("design").click()
        button("fx").click()
        page.locator("#fx-score").click()
        page.locator("#fx-apply").click()
        expect(page.locator("#dialog")).to_be_hidden()
        scored = page.evaluate("JSON.parse(localStorage.getItem('open-ambilight-studio-6'))")
        assert scored["cues"] == mapped["cues"]
        moments = [c["start"] for c in scored["effects"] if c["kind"] in ("jet", "flame", "spark", "laser")]
        assert all(any(abs(t - hit) < 0.001 for t in moments) for hit in hits), (hits, moments)
        print("Visual FX on both recorded hit times OK")
        assert not errors and not external, (errors, external)
        browser.close()


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        raise SystemExit("Run npm run build first.")
    with tempfile.TemporaryDirectory() as tmp:
        music = Path(tmp) / "Two Tides.wav"
        synthesize(music)
        handler = partial(QuietServer, directory=str(DIST))
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                check(f"http://127.0.0.1:{server.server_port}/", music)
            finally:
                server.shutdown()
