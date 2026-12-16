"""Run whole-show motor rehearsal in muted Chrome.

Usage:
    python scripts/smoke_show_travel.py http://localhost:5191/ --amd
    python scripts/smoke_show_travel.py --show path/to/rig.show.json

--show checks the supplied native project without fitting or applying edits.
Set REFERENCE_RESULTS to save screenshots, the travel CSV and the demo draft.
"""

import argparse
import csv
import io
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

WAIT_MS = 180000
DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}


def check_changes(before, after, selected):
    """Moving the position part must not shift the cue clock or light lanes."""
    assert {**before, "cues": after["cues"]} == after
    changed = {}
    for i, (old, new) in enumerate(zip(before["cues"], after["cues"], strict=True)):
        if old == new:
            continue
        original = old.get("transition", {})
        revised = new["transition"]
        program = old.get("program", {})
        authors = {**program.get("fields", {}), "transition": "operator"}
        assert {**old, "transition": revised, "program": {**program, "fields": authors}} == new, i
        assert {
            **original,
            "landPosition": True,
            "parts": revised["parts"],
        } == revised, i
        prior = original.get("parts", [])
        parts = revised["parts"]
        assert all(p in parts for p in prior), i
        added = [p for p in parts if p not in prior]
        assert added, i
        for part in added:
            assert part["lanes"] == ["position"] and part["fixtures"], (i, part["name"])
            assert part["duration"] > 0 and part["delay"] >= 0
            assert part["delay"] + part["duration"] <= new["fade"] + 1e-5, i
        changed[i] = added
    assert selected in changed, (selected, list(changed))
    print(
        f"{len(changed)} cues gained position parts with unchanged GO, fade and light settings."
    )
    return changed[selected][0]


def check_report(report, show, proposal=False):
    """Check arrival coverage against the native cue and fixture identities."""
    versions = {"Draft", "Proposal"} if proposal else {"Draft"}
    seen = {key: set() for key in versions}
    issues = {key: 0 for key in versions}
    for row in csv.DictReader(io.StringIO(report)):
        version = row["Version"]
        i = int(row["Cue"]) - 1
        j = int(row["Fixture"]) - 1
        assert i > 0 and j >= 0 and (i, j) not in seen[version]
        seen[version].add((i, j))
        cue, fixture = show["cues"][i], show["fixtures"][j]
        for field, source in [("Cue ID", cue), ("Fixture ID", fixture)]:
            assert row[field] in (source["id"], "'" + source["id"])
        assert abs(float(row["GO s"]) - cue["time"]) < 1e-5
        assert float(row["Arrival s"]) >= cue["time"]
        issues[version] += row["Review"] == "Yes"
    assert {i for i, _ in seen["Draft"]} == set(range(1, len(show["cues"])))
    if proposal:
        assert seen["Proposal"] == seen["Draft"]
        assert issues["Proposal"] <= issues["Draft"]
    print(
        f"{len(seen['Draft'])} motor checks per version. Rows marked for review {issues}."
    )


def run(site, path, amd):
    folder = os.getenv("REFERENCE_RESULTS")
    out = Path(folder) if folder else None
    if out:
        out.mkdir(exist_ok=True, parents=True)
    errors = []

    def isolate(route):
        request = route.request
        if request.method == "GET" and request.url.startswith((site, "blob:", "data:")):
            route.continue_()
        else:
            errors.append(f"Unexpected {request.method} {request.url}")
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
        page = browser.new_page(viewport=DESKTOP, service_workers="block")
        page.set_default_timeout(15000)
        page.context.route("**/*", isolate)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())

        def action(name):
            return page.locator(f'[data-act="{name}"]:visible').first

        def el(name):
            return page.locator("#" + name)

        def download(control):
            with page.expect_download() as file:
                control.click()
            return file.value.path().read_text(encoding="utf-8-sig")

        def draft():
            return json.loads(download(el("cm-download")))

        def snapshot(name):
            page.evaluate(
                "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))"
            )
            for selector in ("html", "#dialog", ".tm-dock"):
                overflow = page.locator(selector).evaluate(
                    "(e)=>e.scrollWidth-e.clientWidth"
                )
                assert overflow <= 1, (name, selector, overflow)
            if out:
                page.screenshot(path=out / (name + ".png"))

        def wait_for(state):
            expect(el("mt-state")).to_have_attribute(
                "data-state", state, timeout=WAIT_MS
            )
            print(el("mt-state").inner_text(), flush=True)

        def travel():
            expect(el("tm-travel")).to_have_attribute("aria-pressed", "true")

        def open_travel():
            action("project").click()
            page.locator('[data-phase="all"]').click()
            action("motorAudit").click()
            travel()

        if path:
            original = json.loads(path.read_text(encoding="utf-8-sig"))
            page.goto(site, timeout=45000)
            action("project").click()
            with page.expect_file_chooser() as files:
                action("open").click()
            files.value.set_files(path)
            expect(page.locator(".clip[data-cue='0']").first).to_contain_text(
                original["cues"][0]["name"]
            )
            if el("dialog").is_visible():
                page.keyboard.press("Escape")
            open_travel()
        else:
            page.goto(site + "?show=motors", timeout=45000)
            travel()
            # Click synchronously so a fast scan can't finish between a status
            # read and the cancel action, inadvertently starting a fresh scan.
            cancelled = el("mt-state").evaluate("""state => {
                const button = document.getElementById("mt-run");
                if (state.dataset.state !== "checking" || button.disabled) return false;
                button.click();
                return true;
            }""")
            if cancelled:
                wait_for("idle")
                el("mt-run").click()
        wait_for("ready")
        if amd:
            renderer = page.evaluate("""() => {
                const gl = document.querySelector('#stage-gpu').getContext('webgl2');
                return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
            }""")
            print(renderer)
            assert "AMD" in renderer and "Vulkan" in renderer
        before = draft()
        assert before["cues"]
        if path:
            assert [c["id"] for c in before["cues"]] == [
                c["id"] for c in original["cues"]
            ]
        cues = page.locator("[data-mt-cue]")
        fixtures = page.locator("[data-mt-fixture]")
        expect(cues.first).to_be_visible()
        cues.first.click()
        expect(fixtures.first).to_be_visible()
        snapshot("motors-check")
        report = download(el("mt-csv"))
        check_report(report, before)
        print(f"{cues.count()} cue rows, {fixtures.count()} fixture rows displayed.")
        if out:
            (out / "motors-before.csv").write_text(report, encoding="utf-8")
        if not path:
            el("mt-inspect").click()
            expect(el("tm-trace")).to_have_attribute("aria-pressed", "true")
            el("tm-ai").click()
            el("tm-brief").fill("Fix late movers in cues 3–5")
            el("tm-ask").click()
            wait_for("proposal")
            expect(cues).to_have_count(3)
            expect(el("mt-from")).to_have_value("3")
            expect(el("mt-to")).to_have_value("5")
            el("mt-discard").click()
            assert draft() == before
            el("mt-scope").select_option("all")
            el("mt-run").click()
            wait_for("ready")
            expect(cues).to_have_count(len(before["cues"]) - 1)
            print("Inspect, scoped motor direction and discard passed.")
            el("mt-fit").click()
            wait_for("proposal")
            expect(el("mt-accept")).to_be_enabled()
            improved = page.locator("[data-mt-cue].mt-improved").first
            improved.click()
            selected = int(improved.get_attribute("data-mt-cue"))
            expect(page.locator(f'[data-tcue="{selected}"]')).to_have_attribute(
                "aria-pressed", "true"
            )
            expect(fixtures.first).to_be_visible()
            snapshot("motors-proposal")
            comparison = download(el("mt-csv"))
            check_report(comparison, before, proposal=True)
            if out:
                (out / "motors-comparison.csv").write_text(comparison, encoding="utf-8")
        page.set_viewport_size(MOBILE)
        snapshot("motors-mobile")
        assert el("tm-travel").evaluate(
            "(e) => e.getBoundingClientRect().right <= e.parentNode.getBoundingClientRect().right + 1"
        )
        page.set_viewport_size(DESKTOP)
        if path:
            assert draft() == before
            el("cm-close").click()
        else:
            el("mt-accept").click()
            after = draft()
            part = check_changes(before, after, selected)
            el("cm-undo").click()
            assert draft() == before
            el("cm-redo").click()
            assert draft() == after
            el("tm-parallel").click()
            expect(el("tm-parallel")).to_have_attribute("aria-pressed", "true")
            row = page.locator(f'#pt-rows [data-pt="{part["number"]}"]')
            expect(row).to_be_visible()
            expect(row).to_contain_text(part["name"])
            snapshot("motors-parts")
            el("tm-travel").click()
            travel()
            assert draft() == after
            if out:
                (out / "Motor rehearsal.show.json").write_text(
                    json.dumps(after), encoding="utf-8"
                )
            el("cm-save").click()
            expect(el("dialog")).to_be_hidden()
            action("project").click()
            assert json.loads(download(action("save"))) == after
            print("Position parts, undo, redo, draft export and Apply passed.")
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://localhost:5191/")
    parser.add_argument(
        "--show", type=Path, help="Audit a native show without editing it"
    )
    parser.add_argument(
        "--amd", action="store_true", help="Require AMD Vulkan in Chrome"
    )
    args = parser.parse_args()
    run(args.url.rstrip("/") + "/", args.show, args.amd)
