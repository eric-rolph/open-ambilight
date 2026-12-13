"""Verify Studio's saved beat grid against original and altered WAV bytes.

After npm run build, run python scripts/smoke_relink.py with Playwright and
Chrome installed. Uses a generated song, a temporary local site and a clean,
muted browser session. No device, track selection or other server is needed.
"""

from functools import partial
from hashlib import sha256
from http.server import ThreadingHTTPServer
from math import isclose
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_music import BPM, DIST, PICKUP, QuietServer, synthesize
else:
    from smoke_music import BPM, DIST, PICKUP, QuietServer, synthesize


def check(site: str, wav: bytes) -> None:
    errors = []

    def local_only(route):
        url = route.request.url
        if url.startswith((site, "blob:", "data:")):
            route.continue_()
        else:
            errors.append("Unexpected request to " + url)
            route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome", headless=True, args=["--disable-audio-output"]
        )
        context = browser.new_context(
            viewport={"width": 1500, "height": 940}, service_workers="block"
        )
        context.set_default_timeout(15000)
        context.route("**/*", local_only)
        context.on("weberror", lambda event: errors.append(str(event.error)))

        def button(action):
            return page.locator(f'[data-act="{action}"]:visible').first

        def select(name, data):
            with page.expect_file_chooser() as chooser:
                button("loadAudio").click()
            chooser.value.set_files(
                {"name": name, "mimeType": "audio/wav", "buffer": data}
            )

        def saved():
            return page.evaluate(
                "JSON.parse(localStorage.getItem('open-ambilight-studio-6'))"
            )

        page = context.new_page()
        page.goto(site + "#director")
        select("Performance.wav", wav)
        expect(page.locator("#director-state .ready")).to_be_visible(timeout=30000)
        button("aiTake").click()
        expect(page.locator(".cues")).to_be_visible()
        original = saved()
        assert original["beatSha256"] == sha256(wav).hexdigest(), (
            "Missing or incorrect digest"
        )
        assert abs(original["beatOffset"] - PICKUP) < 0.04, (
            "Missed the generated pickup"
        )
        assert abs(original["bpm"] - BPM) < 1, "Incorrect tempo"
        assert len(original["cues"]) > 1, "Director did not score the song"

        # A fresh document shares only the browser's persisted project, not the
        # decoded buffer or the original File object in Studio's identity cache.
        page.close()
        page = context.new_page()
        page.goto(site)
        renamed = "Renamed.wav"
        select(renamed, wav)
        expect(page.locator("footer")).to_contain_text(renamed, timeout=30000)
        expect(page.locator("#studio")).to_have_attribute("data-mode", "design")
        reopened = saved()
        for key in ("beatSha256", "beatOffset", "bpm", "duration", "cues"):
            assert reopened[key] == original[key], f"Relinking changed {key}"
        wave = page.locator("#wave")
        assert float(wave.get_attribute("data-offset")) == original["beatOffset"], (
            "Grid shifted"
        )
        assert isclose(float(wave.get_attribute("data-step")), 60 / original["bpm"]), (
            "Grid tempo changed"
        )
        print(
            f"Renamed WAV restored {len(original['cues'])} cues at {original['beatOffset']:.6f} s."
        )

        # The generated PCM file ends in sample data. Keep its name, length,
        # duration and header identical while changing a single sample byte.
        select(renamed, wav[:-1] + bytes([wav[-1] ^ 1]))
        expect(page.locator("#director-state .ready")).to_be_visible(timeout=30000)
        changed = saved()
        assert "beatOffset" not in changed, "Reused the previous recording's pickup"
        assert "beatSha256" not in changed, "Reused the previous recording's identity"
        assert not errors, errors
        print("One changed byte cleared the previous grid and triggered a fresh scan.")
        browser.close()


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        raise SystemExit("Run npm run build first.")
    with TemporaryDirectory() as tmp:
        track = Path(tmp) / "Performance.wav"
        synthesize(track)
        handler = partial(QuietServer, directory=str(DIST))
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                check(f"http://127.0.0.1:{server.server_port}/", track.read_bytes())
            finally:
                server.shutdown()
