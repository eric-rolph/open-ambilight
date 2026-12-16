"""Exercise file scoring and Song arc in isolated muted Chrome.

    python scripts/smoke_arc_music.py [http://127.0.0.1:5191/]
    python scripts/smoke_arc_music.py https://eric-rolph.github.io/open-ambilight/

Uses only a generated stereo signal. The browser receives no capture permissions
and its requests are limited to the tested site. No model or output is needed.
"""

import csv
import io
import json
import sys
import wave
from array import array
from hashlib import sha256
from math import sin, tau
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

if __package__:
    from .smoke_music import BEAT, BPM, PICKUP, RATE, RELEASES, synthesize
else:
    from smoke_music import BEAT, BPM, PICKUP, RATE, RELEASES, synthesize


def signal():
    """Layer a returning hook over two bass entrances, with opposite stereo polarity."""
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "Source.wav"
        synthesize(path)
        with wave.open(str(path)) as original:
            melody = array("h", original.readframes(original.getnframes()))
    if sys.byteorder == "big":
        melody.byteswap()
    data = array("h")
    for i, v in enumerate(melody):
        t = i / RATE - PICKUP
        beats = t / BEAT
        if 32 <= beats < 48 or 80 <= beats < 96:
            # First impact lands at the drop. The second lands a bar later.
            if int(beats) % 16 != (0 if beats < 48 else 4):
                v = round(v * 0.84)
            phase = beats % 1
            note = [440, 550, 660, 330][int(beats) % 4]
            env = max(0, min(1, 8 * phase, 8 * (1 - phase)))
            v += round(3200 * env * sin(tau * note * phase * BEAT))
        data.extend((v, -v))
    if sys.byteorder == "big":
        data.byteswap()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setparams((2, 2, RATE, len(melody), "NONE", ""))
        out.writeframes(data.tobytes())
    return buf.getvalue()


def check(site, song):
    errors = []
    name = "Hook in stereo.wav"
    digest = sha256(song).hexdigest()
    opened = False

    def static_only(route):
        request = route.request
        if request.method == "GET" and request.url.startswith((site, "data:", "blob:")):
            route.continue_()
            return
        # The launcher may attempt to generate a concept for its demo before
        # the quality selector is visible. Block that request at the browser.
        if opened or not request.url.startswith("http://127.0.0.1:5193/api/"):
            errors.append(f"Unexpected {request.method} request to {request.url}")
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--mute-audio", "--disable-audio-output"],
        )
        context = browser.new_context(
            viewport={"width": 1500, "height": 940},
            accept_downloads=True,
            reduced_motion="reduce",
            service_workers="block",
        )
        context.set_default_timeout(15000)
        context.route("**/*", static_only)
        context.on("weberror", lambda event: errors.append(str(event.error)))
        p = context.new_page()

        def arc(key):
            return p.locator("#arc-" + key)

        def cm(key):
            return p.locator("#cm-" + key)

        def button(action):
            return p.locator(f'[data-act="{action}"]:visible').first

        def saved():
            show = p.evaluate(
                "JSON.parse(localStorage.getItem('open-ambilight-studio-6'))"
            )
            # Autosave deduplicates the 400 fixture maps. Native exports inline
            # each map. Compare every channel after resolving the local links.
            profiles = show.pop("localProfiles", [])
            for fixture in show["fixtures"]:
                mode = fixture.get("personality", {})
                if "localProfile" in mode:
                    assert set(mode) == {"localProfile"} and 0 <= mode["localProfile"] < len(profiles)
                    fixture["personality"] = profiles[mode["localProfile"]]
            return show

        def load(control, title, raw, mime):
            with p.expect_file_chooser() as chosen:
                control.click()
            chosen.value.set_files({"name": title, "mimeType": mime, "buffer": raw})

        def get(control, suffix):
            with p.expect_download() as download:
                control.click()
            assert download.value.suggested_filename.endswith(suffix)
            return download.value.path().read_bytes()

        def draft():
            return json.loads(get(cm("download"), ".show.json"))

        def music():
            p.keyboard.press("a")
            expect(arc("event")).to_be_visible()
            arc("music").click()
            expect(arc("evidence")).to_contain_text("Recording", timeout=30000)
            expect(cm("listen")).to_have_attribute("aria-pressed", "false")

        p.goto(site + "#director", timeout=30000)
        print(
            p.locator("script[type=module][src]").first.get_attribute("src"), flush=True
        )
        expect(p.locator("#director-state")).to_be_visible()
        quality = p.locator('select[data-key="ai.quality"]')
        if quality.count():
            quality.select_option("offline")
            expect(quality).to_have_value("offline")
        opened = True
        load(button("loadAudio"), name, song, "audio/wav")
        expect(p.locator("#concept")).to_contain_text(name, timeout=30000)
        expect(p.locator("#director-state .ready")).to_contain_text(
            "Browser", timeout=30000
        )
        expect(button("aiTake")).to_be_enabled()
        before = saved()
        music()
        original = draft()
        assert abs(original["bpm"] - BPM) < 1
        assert abs(original["beatOffset"] - PICKUP) < 0.025
        assert original["beatSha256"] == digest
        cues = original["cues"]
        drops = [
            i for i, c in enumerate(cues) if c["notes"].startswith(("Drop", "Climax"))
        ]
        assert len(drops) == 2, drops
        # Compare the measured starts to the synthesized signal, independent
        # of the Director's cue labels and the sampler's chosen output rate.
        rows = list(
            csv.DictReader(io.StringIO(get(arc("csv"), ".csv").decode("utf-8-sig")))
        )
        assert len(rows) == len(cues)
        for i, row in enumerate(rows):
            assert (
                int(row["Cue"]) == i + 1
                and float(row["Start seconds"]) == cues[i]["time"]
            )
            for key in ["Energy", "Bass", "Air", "Tone", "Attacks", "Rise"]:
                assert (-100 if key == "Rise" else 0) <= int(row[key]) <= 100, row
            if row["Attack seconds"]:
                assert (
                    float(row["Start seconds"])
                    <= float(row["Attack seconds"])
                    < float(row["End seconds"])
                )
            if row["Related cue"]:
                assert 1 <= int(row["Related cue"]) <= i
        for i, release, delay in zip(drops, RELEASES, (0, 4 * BEAT)):
            assert abs(cues[i]["time"] - release) < 0.04
            target = release + delay
            assert int(rows[i]["Energy"]) >= 75 and int(rows[i]["Bass"]) > 45
            assert abs(float(rows[i]["Attack seconds"]) - target) < 0.04, rows[i]
            arc("event").select_option(str(i))
            expect(arc("reason")).to_have_text(rows[i]["Music notes"])
            arc("peak").click()
            p.wait_for_function(
                "t => Math.abs(document.querySelector('#cm-scrub').valueAsNumber - t) < .001",
                arg=float(rows[i]["Attack seconds"]),
            )
        assert int(rows[drops[1]]["Related cue"]) == drops[0] + 1
        arc("return").click()
        expect(arc("event")).to_have_value(str(drops[0]))
        # Keeping the Director score is available before any arc edits.
        expect(cm("undo")).to_be_disabled()
        print(
            "Measured stereo releases and ordered hook return OK",
            [rows[i]["Attack seconds"] for i in drops],
            flush=True,
        )

        arc("scope").select_option("all")
        arc("direct").click()
        arc("style").select_option("spectrum")
        arc("compose").click()
        expect(cm("undo")).to_be_enabled()
        result = draft()
        assert result["beatSha256"] == digest

        # Only the changed arc fields acquire a new author. A manual import
        # protects the resulting values, while a Director score stays editable.
        def verify_score(after, author):
            expected = json.loads(json.dumps(original))
            assert len(expected["cues"]) == len(after["cues"])
            for cue, updated in zip(expected["cues"], after["cues"]):
                prior = cue["arc"]
                cue["arc"] = updated["arc"]
                for k in ("level", "motion", "width", "palette", "shape", "locked"):
                    if prior.get(k) != cue["arc"].get(k):
                        cue["program"].setdefault("fields", {})["arc." + k] = author
            assert after == expected, "Unexpected change outside the scored dimensions and their authors"

        verify_score(result, "director")
        looks = [cue["arc"] for cue in result["cues"]]
        assert len({look["palette"] for look in looks}) >= 4
        for look in looks:
            assert look["reason"]
            assert all(0 <= look[k] <= 100 for k in ("level", "width", "motion"))
        for i in drops:
            assert looks[i]["level"] > looks[i - 1]["level"] + 45
            assert looks[i]["shape"] == "strike"
        assert looks[drops[1]]["palette"] == "rainbow"
        arc("music").click()
        package = get(arc("save"), ".json")
        assert json.loads(package)["cues"] == [
            {"start": q["time"], "arc": q["arc"]} for q in result["cues"]
        ]
        cm("undo").click()
        assert draft() == original
        arc("scope").select_option("all")
        load(arc("open"), "Hook.arc.json", package, "application/json")
        expect(cm("undo")).to_be_enabled()
        imported = draft()
        assert [q["arc"] for q in imported["cues"]] == looks
        verify_score(imported, "operator")
        expect(cm("listen")).to_have_attribute("aria-pressed", "false")
        print(
            "Scored",
            len(looks),
            "cues, retained timing and reloaded the exported arc",
            flush=True,
        )

        cm("save").click()
        expect(arc("event")).to_have_count(0)
        expect(button("outputs")).to_contain_text("Preview")
        assert saved() == imported, "Applied project differs from downloaded draft"
        button("undo").click()
        assert saved() == before, "Project undo failed to restore the previous project"
        button("redo").click()
        assert saved() == imported
        # Reopen after undo/redo. The original file must still be analyzable.
        music()
        assert draft() == imported
        expect(cm("save")).to_be_disabled()
        cm("close").click()
        expect(arc("event")).to_have_count(0)
        # Verify durable file identity in a fresh document with no decoded PCM.
        p.goto(site + "?reopen=1", timeout=30000)
        renamed = "Same hook renamed.wav"
        load(button("loadAudio"), renamed, song, "audio/wav")
        expect(p.locator("footer")).to_contain_text(renamed, timeout=30000)
        expect(p.locator("#studio")).to_have_attribute("data-mode", "design")
        assert saved() == imported
        music()
        assert draft() == imported
        cm("close").click()
        expect(arc("event")).to_have_count(0)
        assert not errors, errors
        context.close()
        browser.close()
        print(
            "Apply, project undo/redo, repeat scan and SHA-matched relink OK",
            flush=True,
        )


if __name__ == "__main__":
    site = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/").rstrip(
        "/"
    ) + "/"
    check(site, signal())
