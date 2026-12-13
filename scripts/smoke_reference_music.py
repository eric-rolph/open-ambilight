"""Exercise music-aligned Reference looks in muted Chrome with a synthesized WAV.

    python scripts/smoke_reference_music.py http://localhost:5191/
    python scripts/smoke_reference_music.py http://127.0.0.1:5191/ --model

Only --model permits a request to the loopback director, using its default model.
"""

import argparse
import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_arc_music import signal
    from .smoke_music import RELEASES
else:
    from smoke_arc_music import signal
    from smoke_music import RELEASES


DIRECT = "http://127.0.0.1:5193/api/direct"
TITLE = "Stereo test.wav"
LENGTH = 26.244


def check(site, model):
    errors = []
    folder = os.getenv("REFERENCE_RESULTS")
    out = Path(folder) if folder else None
    if out:
        out.mkdir(exist_ok=True, parents=True)

    def isolated(route):
        req = route.request
        if req.method == "GET" and req.url.startswith((site, "blob:", "data:")):
            route.continue_()
        elif req.url == DIRECT:
            # A launcher page may request its demo concept before offline mode.
            if (
                model
                and req.method == "POST"
                and req.post_data_json.get("mode") == "color"
            ):
                route.continue_()
            else:
                route.abort()
        else:
            errors.append(f"Unexpected {req.method} {req.url}")
            route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--mute-audio", "--disable-audio-output"],
        )
        context = browser.new_context(
            viewport={"width": 1540, "height": 960},
            service_workers="block",
        )
        context.set_default_timeout(15000)
        context.route("**/*", isolated)
        context.on("weberror", lambda event: errors.append(str(event.error)))
        page = context.new_page()
        page.on("dialog", lambda dialog: dialog.accept())

        def el(name):
            return page.locator("#" + name)

        def action(name):
            return page.locator(f'[data-act="{name}"]:visible').first

        def draft():
            with page.expect_download() as downloaded:
                el("cm-download").click()
            return json.loads(downloaded.value.path().read_text(encoding="utf-8-sig"))

        song = signal()
        page.goto(site + "#director", timeout=45000)
        expect(el("director-state")).to_be_visible()
        quality = page.locator('select[data-key="ai.quality"]')
        if quality.count():
            quality.select_option("offline")
        with page.expect_file_chooser() as chooser:
            action("loadAudio").click()
        chooser.value.set_files(
            {"name": TITLE, "mimeType": "audio/wav", "buffer": song}
        )
        expect(el("concept")).to_contain_text(TITLE, timeout=30000)
        expect(page.locator("#director-state .ready")).to_contain_text(
            "Browser", timeout=30000
        )
        action("aiTake").click()
        expect(page.locator(".cues")).to_be_visible()
        action("project").click()
        page.locator('[data-phase="program"]').click()
        action("reference").click()
        expect(el("rf-study")).to_have_value("cabin")
        el("rf-file").click()
        for name, n in [("rf-start", 0), ("rf-length", LENGTH)]:
            if float(el(name).input_value()) != n:
                el(name).fill(str(n))
                el(name).press("Tab")
        before = draft()
        passage = before["referencePassages"][0]
        assert passage["start"] == 0 and passage["length"] == LENGTH, passage.keys()

        el("rf-music").click()
        el("rf-scan-song").click()
        drop = (
            page.locator("#rf-landmark option")
            .filter(has_text=re.compile(r"\bDrop\b", re.IGNORECASE))
            .first
        )
        expect(drop).to_be_attached(timeout=30000)
        bar = page.locator('#rf-song-bars [data-scene="drop"]').first
        expect(bar).to_be_visible()
        bar.click()
        expect(el("rf-landmark")).to_have_value(drop.get_attribute("value"))
        el("rf-auto-song").click()
        auto = draft()["referencePassages"][0]
        placed = json.loads(auto["score"])["study"]["frames"]
        assert any(
            f.get("music", {}).get("kind") == "drop"
            and abs(f["arrival"] - RELEASES[0]) < 0.04
            for f in placed
        )
        el("cm-undo").click()
        assert draft() == before
        el("rf-landmark").select_option(drop.get_attribute("value"))
        el("rf-land-look").select_option("3")
        el("rf-align").click()
        aligned = draft()
        saved = aligned["referencePassages"][0]
        study = json.loads(saved["score"])["study"]
        frame = study["frames"][3]
        cue = next(c for c in aligned["cues"] if c["id"] == saved["ids"][3])
        arrival = cue["time"] + cue["fade"]
        # Source time is the video sample, not a musical or exposure peak.
        source = json.loads(passage["score"])["study"]["frames"]
        assert max(range(len(source)), key=lambda j: source[j]["visual"]["level"]) != 3
        assert (
            frame["time"] == source[3]["time"] and abs(frame["time"] - RELEASES[0]) > 1
        )
        assert abs(arrival - RELEASES[0]) <= 0.04, (cue, RELEASES[0])
        assert abs(frame["arrival"] - arrival) < 0.00001
        assert (
            frame["music"]["kind"] == "drop" and 0 <= frame["music"]["confidence"] <= 1
        )
        el("cm-undo").click()
        assert draft() == before
        el("cm-redo").click()
        assert draft() == aligned
        print(
            f"Look 4 arrived at {arrival:.5f} s. Synthesized bass return at {RELEASES[0]:.5f} s."
        )

        if model:
            el("rf-ai").click()
            el("rf-color-mode").click()
            el("rf-color-brief").fill(
                "Open in midnight blue, build to gold on the drop, then return to blue."
            )
            with page.expect_response(DIRECT, timeout=165000) as response:
                el("rf-color-ai").click()
            expect(el("rf-stop")).to_be_hidden(timeout=30000)
            result = response.value
            assert result.ok, result.status
            body = result.request.post_data_json
            assert TITLE not in json.dumps(body)
            marks = [(f["number"], f["music"]) for f in body["frames"] if "music" in f]
            assert marks == [(4, {**frame["music"], "at": round(arrival, 5)})], marks
            colors = result.json()["colors"]
            assert [c["n"] for c in colors if c["choice"] == "gold"] == [4], colors
            el("rf-accept").click()
            colored = draft()
            revised = json.loads(colored["referencePassages"][0]["score"])["study"][
                "frames"
            ][3]
            assert revised["colors"] != frame["colors"]
            assert {**frame, "colors": revised["colors"]} == revised
            print("Local model placed gold at the measured drop and preserved timing.")
        else:
            el("rf-ai").click()
            el("rf-color-mode").click()
            el("rf-recipe").select_option("drop")
            el("rf-color-plan").click()
            el("rf-accept").click()
            colored = draft()
            print("Offline drop palette applied.")
        looks = json.loads(colored["referencePassages"][0]["score"])["study"]["frames"]
        assert looks[3]["music"] == frame["music"]
        assert looks[3]["arrival"] == frame["arrival"]
        assert looks[3]["colors"] != frame["colors"]
        el("rf-ai").click()
        el("rf-motion-mode").click()
        el("rf-score-drops").click()
        expect(page.locator('[data-proposal="3"]')).to_be_checked()
        selected = page.locator("[data-proposal]:checked").evaluate_all(
            "(nodes) => nodes.map(el=>Number(el.dataset.proposal))"
        )
        el("rf-check-kept").check()
        el("rf-accept").click()
        expect(el("rf-keep-travel")).to_be_visible(timeout=60000)
        proposed = draft()
        suggested = json.loads(proposed["referencePassages"][0]["score"])["study"][
            "frames"
        ]
        assert suggested[3]["motor"]["duration"] > 0
        assert all(i in selected for i, f in enumerate(suggested) if "motor" in f)
        el("cm-after").click()
        staged = draft()
        el("rf-keep-travel").click()
        assert draft() == proposed
        el("cm-undo").click()
        assert draft() == staged
        print("Motor fitting only touched accepted looks and can be undone separately.")
        passage = staged["referencePassages"][0]
        staged_frame = json.loads(passage["score"])["study"]["frames"][3]
        assert staged_frame["colors"] == looks[3]["colors"]
        assert staged_frame["design"]["style"] == "cross"
        hit = next(c for c in staged["cues"] if c["id"] == passage["ids"][3])
        assert any(layer.get("movement") == "cross" for layer in hit["layers"])
        assert abs(hit["time"] + hit["fade"] - arrival) < 0.00001
        el("cm-undo").click()
        assert draft() == colored
        el("cm-redo").click()
        assert draft() == staged
        print("Staged drop crosses the beams on time and preserves the palette.")
        el("rf-music").click()
        page.locator('#rf-song-links [data-marker="3"]').click()
        expect(el("rf-land-look")).to_have_value("3")
        expect(el("rf-event-kind")).to_have_value("drop")
        if out:
            (out / TITLE).write_bytes(song)
            (out / "Landing.show.json").write_text(json.dumps(staged), encoding="utf-8")
            el("rf-music").click()
            page.wait_for_timeout(400)
            page.screenshot(path=str(out / "music.png"))
            for width in (390, 1024):
                page.set_viewport_size({"width": width, "height": 820})
                page.wait_for_timeout(220)
                page.screenshot(path=str(out / f"music-{width}.png"))
                assert page.locator(".cm-side").evaluate(
                    "(e)=>e.scrollWidth<=e.clientWidth+1"
                )
            page.set_viewport_size({"width": 1540, "height": 960})

        # Observe the real Web Audio nodes without mocking the transport.
        page.evaluate("""() => {
            const proto = AudioBufferSourceNode.prototype;
            const start = proto.start, stop = proto.stop;
            window.loops = [];
            proto.start = function (...args) {
                start.apply(this, args);
                if (this.loop) window.loops.push(this);
            };
            proto.stop = function (...args) {
                stop.apply(this, args);
                this.stopped = true;
            };
        }""")
        listen = el("rf-listen")
        expect(listen).to_have_attribute("aria-pressed", "false")
        listen.click()
        expect(listen).to_have_attribute("aria-pressed", "true")
        page.wait_for_function("loops.length > 0 && !loops.at(-1).stopped")
        span = page.evaluate("() => loops.at(-1).loopEnd - loops.at(-1).loopStart")
        assert abs(span - LENGTH) < 0.005, span
        listen.click()
        expect(listen).to_have_attribute("aria-pressed", "false")
        page.wait_for_function("loops.every(node => node.stopped)")
        el("rf-hear-hit").click()
        page.wait_for_function("loops.length >= 2 && !loops.at(-1).stopped")
        page.wait_for_function("loops.every(node => node.stopped)", timeout=10000)
        end = float(el("cm-scrub").input_value()) * LENGTH
        assert abs(end - arrival - 2) < 0.01, end
        el("cm-play").click()
        page.wait_for_function("loops.length >= 3 && !loops.at(-1).stopped")
        el("cm-close").click()
        expect(el("dialog")).to_be_hidden()
        page.wait_for_function("loops.every(node => node.stopped)")
        assert not errors, errors
        print("Audio monitor loop, mute and close passed.")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://localhost:5191/")
    parser.add_argument("--model", action="store_true")
    args = parser.parse_args()
    site = args.url.rstrip("/") + "/"
    if args.model and site != "http://127.0.0.1:5191/":
        parser.error(
            "--model requires the local Studio launcher at http://127.0.0.1:5191/"
        )
    check(site, args.model)
