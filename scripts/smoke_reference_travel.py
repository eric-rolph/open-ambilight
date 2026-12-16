"""Check position lead, musical arrivals and undo in muted Chrome.

Omit --show for the built-in 400-fixture Nightfall rehearsal.
Generate the input with REFERENCE_RESULTS set when running smoke_reference_music.py.
Run python scripts/smoke_reference_travel.py --show path/to/Landing.show.json
with Stereo test.wav alongside the show. Use --amd to require Radeon Vulkan.
"""

import argparse
import csv
import io
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def drop(show):
    passage = show["referencePassages"][0]
    frame = json.loads(passage["score"])["study"]["frames"][3]
    assert frame["music"]["kind"] == "drop"
    return frame, next(c for c in show["cues"] if c["id"] == passage["ids"][3])


def verify(before, after):
    original, old = drop(before)
    frame, cue = drop(after)
    motor = frame["motor"]
    assert motor["duration"] > 0 and motor["settle"] >= 0
    assert {**original, "motor": motor} == frame
    assert old["id"] == cue["id"]
    assert old["layers"] == cue["layers"]
    assert cue["time"] < old["time"]
    arrival = old["time"] + old["fade"]
    assert abs(cue["time"] + cue["fade"] - arrival) < 1e-5
    transition = cue["transition"]
    (part,) = transition["parts"]
    assert part["lanes"] == ["position"] and part["fixtures"]
    assert abs(part["duration"] - motor["duration"]) < 1e-5
    assert abs(part["delay"] + part["duration"] + motor["settle"] - cue["fade"]) < 1e-5
    for group in {f["group"] for f in after["fixtures"]}:
        span = transition["groups"][group]
        assert abs(cue["time"] + span["start"] * cue["fade"] - old["time"]) < 1e-5
        assert span["end"] == 1
    print(
        f"Look 4 starts moving {old['time'] - cue['time']:.5f} s earlier, light arrives at {arrival:.5f} s."
    )


def check(site, path, amd):
    errors = []
    folder = os.getenv("REFERENCE_RESULTS")
    out = Path(folder) if folder else None
    if out:
        out.mkdir(exist_ok=True, parents=True)

    def isolate(route):
        req = route.request
        if req.method == "GET" and req.url.startswith((site, "blob:", "data:")):
            route.continue_()
        else:
            errors.append(f"Unexpected {req.method} {req.url}")
            route.abort()

    with sync_playwright() as pw:
        flags = ["--mute-audio", "--disable-audio-output"]
        if amd:
            flags += [
                "--enable-gpu",
                "--disable-software-rasterizer",
                "--force-low-power-gpu",
                "--use-angle=vulkan",
            ]
        browser = pw.chromium.launch(
            channel="chrome",
            headless=True,
            args=flags,
            env={**os.environ, "VK_LOADER_DRIVERS_SELECT": "*amd-vulkan64.json"}
            if amd
            else None,
        )
        desktop = {"width": 1540, "height": 960}
        page = browser.new_page(viewport=desktop, service_workers="block")
        page.set_default_timeout(15000)
        page.context.route("**/*", isolate)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())

        def action(name):
            page.locator(f'[data-act="{name}"]:visible').first.click()

        def upload(name, file):
            with page.expect_file_chooser() as files:
                action(name)
            files.value.set_files(file)

        def download(selector):
            with page.expect_download() as file:
                page.locator(selector).click()
            return file.value.path().read_text(encoding="utf-8-sig")

        def draft():
            return json.loads(download("#cm-download"))

        def shot(name):
            if out:
                page.screenshot(path=str(out / (name + ".png")))

        if path:
            page.goto(site, timeout=45000)
            action("project")
            upload("open", path)
            expect(page.locator(".clip[data-cue='3']").first).to_contain_text(
                drop(json.loads(path.read_text(encoding="utf-8-sig")))[1]["name"]
            )
            if page.locator("#dialog").is_visible():
                page.keyboard.press("Escape")
            action("cues")
            audio = path.with_name("Stereo test.wav")
            upload("loadAudio", audio)
            expect(page.locator("body")).to_contain_text(audio.name, timeout=30000)
            action("project")
            page.locator('[data-phase="program"]').click()
            action("reference")
            expect(page.locator("#rf-study")).to_have_value("saved-0")
        else:
            page.goto(site + "?show=reference&study=cabin", timeout=45000)
            expect(page.locator("#rf-study")).to_have_value("cabin")
            assert len(draft()["fixtures"]) == 400
            page.locator("#rf-file").click()
            page.locator("#rf-start").fill("30")
            page.locator("#rf-start").press("Tab")
            page.locator("#rf-music").click()
            page.locator("#rf-scan-song").click()
            event = page.locator('#rf-song-bars [data-scene="drop"]').first
            event.click()
            assert float(page.locator("#rf-event-time").input_value()) == 45
            page.locator("#rf-land-look").select_option("3")
            page.locator("#rf-align").click()
            page.locator("#rf-ai").click()
            page.locator("#rf-motion-mode").click()
            page.locator("#rf-score-drops").click()
            page.locator("#rf-accept").click()
            page.locator("#rf-ai").click()
            page.locator("#rf-color-mode").click()
            page.locator("#rf-recipe").select_option("drop")
            page.locator("#rf-color-plan").click()
            page.locator("#rf-accept").click()
        if amd:
            renderer = page.evaluate("""() => {
                const gl = document.querySelector('#stage-gpu').getContext('webgl2');
                return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
            }""")
            print(renderer)
            assert "AMD" in renderer and "Vulkan" in renderer
        before = draft()
        page.locator(".cm-tabs button").filter(has_text="Travel").click()
        page.locator("#rf-check-travel").click()
        fourth = page.locator('#rf-travel-data [data-travel="3"]')
        expect(fourth).to_be_visible(timeout=90000)
        fourth.click()
        shot("travel-check")
        page.locator("#rf-propose-travel").click()
        keep = page.locator("#rf-keep-travel")
        expect(keep).to_be_visible(timeout=90000)
        expect(keep).to_be_enabled(timeout=90000)
        print(page.locator("#rf-travel-status").inner_text())
        assert page.locator(".cm-tabs").evaluate(
            "(e)=>new Set([...e.children].map(n=>n.offsetTop)).size===1 && e.scrollWidth<=e.clientWidth+1"
        )
        shot("travel-proposal")
        page.set_viewport_size({"width": 390, "height": 820})
        fourth.scroll_into_view_if_needed()
        assert page.locator(".cm-tabs").evaluate(
            "(e)=>new Set([...e.children].map(n=>n.offsetTop)).size===1 && e.scrollWidth<=e.clientWidth+1"
        )
        shot("travel-mobile")
        page.set_viewport_size(desktop)
        report = download("#rf-travel-csv")
        header, *rows = csv.reader(io.StringIO(report))
        assert rows and len(header) > 1 and all(len(row) == len(header) for row in rows)
        checks = list(csv.DictReader(io.StringIO(report)))

        def peak(which):
            return max(
                max(
                    float(r[k])
                    for k in ("Simulated pan error deg", "Simulated tilt error deg")
                )
                for r in checks
                if r["Version"] == which and r["Look"] == "4"
            )

        print(
            f"Look 4 simulated peak error {peak('Draft'):.3f} → {peak('Proposal'):.3f} degrees"
        )
        assert peak("Proposal") < peak("Draft")
        # The imported rehearsal follows the active patch, which can include
        # tilting pixel bars. Check every export key, including both passes.
        def driven(fixture):
            if not fixture["enabled"] or not before["levels"][fixture["group"]]:
                return False
            profile = fixture.get("personality")
            if profile:
                return any(ch["role"] in ("pan", "tilt") for ch in profile["channels"])
            return fixture["profile"] == "head"

        drives = {f["id"] for f in before["fixtures"] if driven(f)}
        if not path:
            assert len(drives) == 192
        frames = json.loads(before["referencePassages"][0]["score"])["study"]["frames"]
        expected = {
            (version, str(look), fixture)
            for version in ("Draft", "Proposal")
            for look in range(2, len(frames) + 1)
            for fixture in drives
        }
        actual = {(r["Version"], r["Look"], r["Fixture ID"]) for r in checks}
        assert len(actual) == len(checks), "Duplicate movement check"
        assert actual == expected, (len(expected - actual), "missing", len(actual - expected), "unexpected")
        keep.click()
        after = draft()
        verify(before, after)
        if out:
            (out / "travel.csv").write_text(report, encoding="utf-8")
            (out / "Travel.show.json").write_text(json.dumps(after), encoding="utf-8")
        page.locator("#cm-undo").click()
        assert draft() == before
        page.locator("#cm-redo").click()
        assert draft() == after
        assert not errors, errors
        print(f"{len(rows)} travel rows exported. Keep, undo and redo passed.")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://localhost:5191/")
    parser.add_argument("--show", type=Path)
    parser.add_argument("--amd", action="store_true")
    args = parser.parse_args()
    check(
        args.url.rstrip("/") + "/", args.show.resolve() if args.show else None, args.amd
    )
