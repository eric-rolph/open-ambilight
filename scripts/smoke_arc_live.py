"""Exercise live Director → Song arc with a generated tab in isolated Chrome.

Run python scripts/smoke_arc_live.py against the built Studio. The only live
source is a synthetic WAV in a new tab. All requests stay on a temporary local
site. Physical audio output is disabled and no lighting connection is opened.
"""

import csv
import io
import json
import threading
from functools import partial
from http.server import ThreadingHTTPServer
from math import floor
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_music import BEAT, DIST, RELEASES, QuietServer, synthesize
else:
    from smoke_music import BEAT, DIST, RELEASES, QuietServer, synthesize


def verify_reading(row, show, index):
    cues = show["cues"]
    live = cues[index]["live"]
    fields = {"energy", "bass", "air", "attacks", "tone", "rise"}
    # A transient is present in this particular passage. Only aggregate
    # numbers and the strongest onset time should survive the capture.
    assert set(live) == fields | {"start", "end", "peak"}, live
    end = cues[index + 1]["time"] if index + 1 < len(cues) else show["duration"]
    assert cues[index]["time"] == live["start"] == float(row["Start seconds"])
    assert end == live["end"] == float(row["End seconds"])
    assert live["start"] <= live["peak"] < end, live
    assert float(row["Attack seconds"]) == live["peak"]
    assert row["Source"] == "Live input" and int(row["Cue"]) == index + 1, row
    for key in fields:
        assert (
            type(live[key]) is int
            and (-100 if key == "rise" else 0) <= live[key] <= 100
        )
        assert live[key] == int(row[key.capitalize()]), (key, live, row)
    assert live["bass"] > 0 and live["energy"] > 0, live
    return live


def check(site, song):
    errors = []

    def local_only(route):
        request = route.request
        if request.method == "GET" and request.url.startswith((site, "blob:", "data:")):
            route.continue_()
        else:
            errors.append(f"Unexpected {request.method} to {request.url}")
            route.abort()

    with sync_playwright() as pw:
        # Chrome's normal --mute-audio also mutes shared tabs. Use a silent
        # output sink so the Web Audio graph still receives the signal.
        browser = pw.chromium.launch(
            channel="chrome",
            headless=True,
            ignore_default_args=["--mute-audio"],
            args=[
                "--disable-audio-output",
                "--autoplay-policy=no-user-gesture-required",
                "--auto-select-tab-capture-source-by-title=Song arc generated signal",
            ],
        )
        context = browser.new_context(
            viewport={"width": 1500, "height": 940},
            accept_downloads=True,
            service_workers="block",
        )
        context.set_default_timeout(12000)
        context.on("weberror", lambda e: errors.append(str(e.error)))
        context.route("**/*", local_only)
        source = context.new_page()
        source.set_content(
            '<title>Song arc generated signal</title><input type="file"><audio></audio>'
        )
        source.locator("input").set_input_files(song)
        p = context.new_page()

        def arc(key):
            return p.locator("#arc-" + key)

        def button(action):
            return p.locator(f'[data-act="{action}"]:visible').first

        def download(control):
            with p.expect_download() as result:
                control.click()
            return result.value.path().read_bytes()

        def draft():
            return json.loads(download(p.locator("#cm-download")))

        p.goto(site + "#director", wait_until="networkidle", timeout=30000)
        expect(button("source:system")).to_be_visible()
        source.evaluate("""() => {
          const m=document.querySelector('audio')
          m.src=URL.createObjectURL(document.querySelector('input').files[0])
          return m.play()
        }""")
        button("source:system").click()
        p.bring_to_front()
        expect(p.locator("#sync")).to_contain_text("Listening")
        p.bring_to_front()
        expect(p.locator("#score-clips")).to_contain_text("Drop", timeout=19500)
        now = source.locator("audio").evaluate("m => m.currentTime")
        assert abs(now - RELEASES[0]) < 1.5, ("Unexpected drop time", now)
        p.keyboard.press("a")
        expect(button("arcTake")).to_be_visible()
        # Keep listening through a full bar while the handoff dialog is open.
        source.wait_for_function(
            "t => document.querySelector('audio').currentTime >= t",
            arg=now + 4 * BEAT,
            polling=100,
        )
        button("arcTake").click()
        expect(arc("graph")).to_be_visible()
        expect(p.locator("#cm-listen")).to_have_count(0)
        original = draft()
        drops = [
            i
            for i, c in enumerate(original["cues"])
            if c["notes"].startswith(("Drop", "Climax"))
        ]
        assert len(drops) == 1, drops
        index = drops[0]
        arc("event").select_option(str(index))
        arc("music").click()
        expect(arc("evidence")).to_contain_text("Live input")
        sheet = list(
            csv.DictReader(io.StringIO(download(arc("csv")).decode("utf-8-sig")))
        )
        assert len(sheet) == len(original["cues"])
        live = verify_reading(sheet[index], original, index)
        expect(arc("reason")).to_have_text(sheet[index]["Music notes"])
        arc("peak").click()
        p.wait_for_function(
            "t => Math.abs(document.querySelector('#cm-scrub').valueAsNumber - t) < .001",
            arg=live["peak"],
        )
        print("Live capture and cue sheet agree on drop", index + 1, live, flush=True)

        arc("scope").select_option("all")
        arc("direct").click()
        arc("style").select_option("intimate")
        arc("compose").click()
        expect(p.locator("#cm-save")).to_be_enabled()
        scored = draft()
        assert len(scored["cues"]) == len(original["cues"])
        for old, new in zip(original["cues"], scored["cues"], strict=True):
            assert {**old, "arc": new["arc"]} == new, (
                "Scoring changed more than the look"
            )
        # Check the acoustic peak's motion against the *captured* metrics,
        # independently of the values shown by the cue sheet.
        look = scored["cues"][index]["arc"]
        energy = (
            0.54 * live["energy"]
            + 0.23 * live["bass"]
            + 0.14 * live["attacks"]
            + 0.09 * live["air"]
        )
        motion = (83 + 0.14 * energy + 0.16 * live["attacks"]) * 0.36
        assert look["motion"] == floor(motion + 0.5), (look, live)
        assert look["palette"] == "gold" and look["shape"] == "swell"
        assert look != original["cues"][index]["arc"]
        p.locator("#cm-save").click()
        expect(arc("graph")).to_have_count(0)
        expect(button("outputs")).to_contain_text("Preview")
        p.keyboard.press("a")
        expect(arc("graph")).to_be_visible()
        arc("event").select_option(str(index))
        arc("music").click()
        expect(arc("evidence")).to_contain_text("Live input")
        assert draft()["cues"] == scored["cues"]
        expect(p.locator("#cm-save")).to_be_disabled()
        # Start a fresh Studio document with no source tab or retained live
        # analysis. The saved cue data alone must power the Music panel.
        p.locator("#cm-close").click()
        source.close()
        p.goto(site + "?reopen=1", wait_until="networkidle", timeout=30000)
        p.keyboard.press("a")
        expect(arc("graph")).to_be_visible()
        arc("event").select_option(str(index))
        arc("music").click()
        expect(arc("evidence")).to_contain_text("Live input")
        expect(p.locator("#cm-listen")).to_have_count(0)
        assert draft()["cues"] == scored["cues"]
        assert not errors, errors
        print(
            "Live measurements drove scoring and survived Apply, reopen and a fresh document"
        )
        browser.close()


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        raise SystemExit("Run npm run build first.")
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "Generated.wav"
        synthesize(path)
        handler = partial(QuietServer, directory=str(DIST))
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                check(f"http://127.0.0.1:{server.server_port}/", path)
            finally:
                server.shutdown()
