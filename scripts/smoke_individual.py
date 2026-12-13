"""Exercise individual timing in muted Chrome, including a failed model request on loopback."""

import os
import sys
import json
from playwright.sync_api import sync_playwright, expect
from pathlib import Path

base = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if base:
    base.mkdir(parents=True, exist_ok=True)
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = b.new_page(
        viewport={"width": 1540, "height": 960},
        service_workers="block",
        reduced_motion="reduce",
    )
    errors = []
    p.on("pageerror", lambda e: (errors.append(e), print(e)))
    p.set_default_timeout(13000)
    p.on("dialog", lambda d: d.accept())
    p.goto(url + "?show=individual&cue=4", timeout=30000)

    def go(k):
        p.locator('[data-act="' + k + '"]:visible').first.click()

    def save():
        go("project")
        with p.expect_download() as dl:
            go("save")
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return json.loads(dl.value.path().read_text(encoding="utf-8-sig"))

    def shot(k):
        if base:
            p.screenshot(path=str(base / ("it-" + k + ".png")))

    def el(id):
        return p.locator("#" + id)

    def click(id):
        el(id).click()

    def put(id, value):
        el(id).fill(str(value))
        el(id).press("Tab")

    def select(id, value):
        el(id).select_option(value)

    def download(id):
        with p.expect_download() as event:
            click(id)
        return event.value.path().read_text(encoding="utf-8-sig")

    def draft():
        return json.loads(download("cm-download"))

    def shotStage(which):
        click("cm-" + which)
        p.wait_for_timeout(200)
        area = p.locator(".cm-stage").bounding_box()
        area.update(
            x=area["x"] + 50,
            y=area["y"] + 95,
            height=area["height"] - 174,
            width=area["width"] - 100,
        )
        return p.screenshot(clip=area)

    def checkMobile():
        for w, h in [(1280, 720), (920, 760), (735, 890), (375, 812), (320, 690)]:
            p.set_viewport_size({"width": w, "height": h})
            p.wait_for_timeout(90)
            for key in ["tm-individual", "tm-trace", "tm-groups", "tm-attributes"]:
                click(key)
                for node in [
                    ".tm-modes",
                    ".tm-dock",
                    ".cm-side",
                    ".cm-tabs",
                    ".cm-scroll",
                ]:
                    overflow = p.locator(node).evaluate(
                        "(n)=>n.scrollWidth-n.clientWidth"
                    )
                    assert overflow <= 1, (w, key, node, overflow)
            click("tm-individual")
            if w == 375:
                shot("mobile")
        p.set_viewport_size({"width": 1540, "height": 960})

    try:
        expect(el("tm-individual")).to_have_attribute("aria-pressed", "true")
        expect(el("it-range")).to_have_value("1-96")
        expect(el("it-source")).to_have_text("Individual")
        click("cm-play")
        select("cm-scope", "fade")
        p.locator("#cm-scrub").evaluate(
            "e=>{e.value='0.48';e.dispatchEvent(new Event('input',{bubbles:true}))}"
        )
        p.wait_for_timeout(320)
        shot("stage")
        select("it-bank", "optics")

        def aperture(at):
            el("cm-scrub").evaluate(
                "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}",
                at,
            )
            p.wait_for_timeout(180)
            txt = el("it-live").locator("b").inner_text()
            assert txt.startswith("Iris "), txt
            return int(txt[5:-1])

        start, mid, end = aperture(0.01), aperture(0.2), aperture(0.99)
        print("Rendered iris at 1%, 20% and 99%", start, mid, end, flush=True)
        assert 0 < start < mid < end <= 100
        aperture(0.48)
        select("it-bank", "position")
        original = draft()
        keys = [f["id"] for f in original["fixtures"]]
        assert len(keys) == 400

        def edits(show, idx=3):
            return show["cues"][idx]["transition"]["individual"]

        initial = edits(original)
        assert len(initial) == 96 and set(initial[keys[0]]) == {
            "pan",
            "tilt",
            "color",
            "iris",
        }
        click("it-clear")
        assert shotStage("before") != shotStage("after"), (
            "Selected timing must change the paused 3D view"
        )
        click("cm-undo")
        expect(el("cm-save")).to_be_disabled()
        el("it-range").fill("1-6,8")
        click("it-set")
        expect(el("it-count")).to_contain_text("7 selected")
        select("it-order", "reverse")
        el("it-spread").evaluate(
            "e=>{e.value='60';e.dispatchEvent(new Event('input',{bubbles:true}))}"
        )
        click("it-fan")
        fanned = draft()
        values = edits(fanned)
        for n, k in enumerate([*keys[:6], keys[7]]):
            assert abs(values[k]["pan"]["start"] - (6 - n) * 0.1) < 1e-6
            assert abs(values[k]["pan"]["end"] - (10 - n) * 0.1) < 1e-6
            assert all(values[k][a] == initial[k][a] for a in ["tilt", "color", "iris"])
        assert values[keys[6]] == initial[keys[6]]
        click("it-next")
        expect(el("it-focus")).to_have_value("1")
        click("it-match")
        assert edits(draft())[keys[0]]["pan"] == values[keys[1]]["pan"]
        click("cm-undo")
        click("it-release")
        assert "pan" not in edits(draft())[keys[0]]
        click("cm-undo")
        select("it-bank", "optics")
        expect(el("tm-label")).to_have_text("Iris")
        click("it-score")
        scored = draft()
        assert edits(scored)[keys[0]]["iris"] != values[keys[0]]["iris"]
        for k in keys[:6]:
            assert edits(scored)[k]["pan"] == values[k]["pan"]
        assert [c["layers"] for c in original["cues"]] == [
            c["layers"] for c in scored["cues"]
        ]
        shot("optics")
        el("it-range").fill("1")
        el("it-range").press("Enter")
        select("tm-display", "percent")
        put("tm-start", 0)
        put("tm-end", 70)
        select("tm-ease", "out")
        track = p.locator('[data-row="iris"] .tm-track')
        x = track.bounding_box()
        p.mouse.move(x["x"] + 0.7 * x["width"], x["y"] + 0.5 * x["height"])
        p.mouse.down()
        p.mouse.move(x["x"] + 0.8 * x["width"], x["y"] + 0.5 * x["height"], steps=7)
        p.mouse.up()
        expect(el("tm-end")).to_have_value("80")
        assert edits(draft())[keys[0]]["iris"] == dict(start=0, end=0.8, ease="out")
        click("tm-ai")
        click("it-example")
        expect(el("tm-lines")).to_have_value("fixture 1 iris 15 80 smooth")
        if el("tm-ask").inner_text().strip() == "Draft commands":
            el("tm-brief").fill("Fan pan left to right across fixtures 1-6 by 45%")
            click("tm-ask")
            expect(el("tm-lines")).to_have_value("fixture 1-6 pan fan left 45")
            click("tm-run")
            el("tm-brief").fill("Score iris on selected fixtures")
            click("tm-ask")
            expect(el("tm-lines")).to_have_value("fixture 1 iris score")
            click("tm-run")
            assert edits(draft())[keys[0]]["iris"] != dict(start=0, end=0.8, ease="out")
        else:
            p.route("http://127.0.0.1:5193/api/direct", lambda route: route.abort())
            el("tm-brief").fill("Snap iris on fixture 1 at 70%")
            click("tm-ask")
            expect(el("tm-feedback")).to_contain_text("built-in draft")
            expect(el("tm-lines")).to_have_value("fixture 1 iris 70 70 hold")
            p.unroute("http://127.0.0.1:5193/api/direct")
        el("tm-lines").fill("fixture 2-3 tilt 0.2s 1.2s linear")
        click("tm-run")
        edited = draft()
        assert abs(edits(edited)[keys[1]]["tilt"]["start"] - 0.2 / 3.75) < 1e-6
        click("tm-look")
        expect(el("tm-look-panel")).to_be_visible()
        click("tm-trace")
        select("it-bank", "position")
        select("tm-fixture", "1")
        click("it-edit")
        expect(el("it-range")).to_have_value("2")
        click("tm-file")
        sheet = download("tm-csv")
        assert ',"Pan","smooth","Individual",' in sheet
        timing = download("tm-export")
        assert json.loads(timing)["transition"] == edited["cues"][3]["transition"]
        if base:
            (base / "cross.show.json").write_text(
                json.dumps(edited, ensure_ascii=False), encoding="utf8"
            )
        if base:
            (base / "cross.csv").write_text(sheet, encoding="utf-8-sig")
        if base:
            (base / "cross.timing.json").write_text(timing, encoding="utf8")
        checkMobile()
        click("cm-save")
        expect(p.locator("#dialog")).to_be_hidden()
        assert save()["cues"] == edited["cues"]
        go("undo")
        assert save()["cues"] == original["cues"]
        go("fixtureTime")
        expect(el("tm-individual")).to_have_attribute("aria-pressed", "true")
        expect(el("it-count")).to_contain_text("selected")
        click("cm-close")
        assert not errors
        print(
            "400-fixture patch, 96 timed heads, per-fixture fan, match, clear, score, drag, exact edit, Direct, playback preview, five widths, CSV, JSON and undo OK",
            flush=True,
        )
    finally:
        shot("last")
    b.close()
