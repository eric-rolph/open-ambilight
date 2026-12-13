"""Exercise multipart cue timing in muted Chrome, including a failed model request on loopback."""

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
        service_workers="allow" if "--offline" in sys.argv else "block",
        reduced_motion="reduce",
    )
    errors = []
    p.on("pageerror", lambda e: (errors.append(e), print(e)))
    p.set_default_timeout(13000)
    p.on("dialog", lambda d: d.accept())
    p.goto(url + "?show=parts&cue=4", timeout=30000)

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
            p.screenshot(path=str(base / ("part-" + k + ".png")))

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

    def scrub(n):
        el("cm-scrub").evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}",
            n,
        )
        p.wait_for_timeout(190)
        return el("it-live").locator("b").inner_text()

    def parts(s):
        return s["cues"][3]["transition"]["parts"]

    def responsive():
        for w, h in [(1280, 720), (920, 760), (735, 890), (375, 812), (320, 690)]:
            p.set_viewport_size({"width": w, "height": h})
            p.wait_for_timeout(120)
            for node in [
                ".tm-modes",
                ".tm-dock",
                ".cm-side",
                ".cm-tabs",
                ".cm-scroll",
                "#pt-rows",
            ]:
                overflow = p.locator(node).evaluate("(n)=>n.scrollWidth-n.clientWidth")
                assert overflow <= 1, (w, node, overflow)
            assert p.locator(".cm-tabs").evaluate(
                "e=>new Set([...e.children].map(n=>n.offsetTop)).size===1"
            )
            if w == 375:
                shot("mobile")
            if w <= 375:
                assert p.locator("#pt-scale span").count() <= 6
        p.set_viewport_size({"width": 1540, "height": 960})
        p.wait_for_timeout(150)

    try:
        if "--offline" in sys.argv:
            p.wait_for_function(
                "Boolean(navigator.serviceWorker.controller)", timeout=30000
            )
            p.context.set_offline(True)
            p.reload(timeout=20000)
        expect(el("tm-parallel")).to_have_attribute("aria-pressed", "true")
        click("cm-play")
        select("cm-scope", "fade")
        original = draft()
        assert len(original["fixtures"]) == 400
        assert len(parts(original)) == 4
        assert len(parts(original)[0]["fixtures"]) == 96
        assert original["cues"][3]["fade"] == 0.9375
        assert [scrub(n) for n in [0.2, 0.4, 0.5, 0.6]] == [
            "Iris 25%",
            "Iris 25%",
            "Iris 75%",
            "Iris 100%",
        ]
        print("Iris held past base fade, opened within part 1", flush=True)
        shot("festival")
        responsive()
        click("pt-seek")
        expect(el("it-live").locator("b")).to_have_text("Iris 25%")
        click("pt-finish")
        expect(el("it-live").locator("b")).to_have_text("Iris 100%")
        expect(el("tm-stamp")).to_have_text("Complete")
        # A delayed snap on the final frame must be inspectable while paused.
        put("pt-delay", 5)
        put("pt-duration", 0)
        scrub(0.999)
        expect(el("it-live").locator("b")).to_have_text("Iris 25%")
        click("pt-finish")
        expect(el("it-live").locator("b")).to_have_text("Iris 100%")
        click("cm-undo")
        click("cm-undo")
        select("tm-unit", "beats")
        expect(el("pt-delay")).to_have_value("4")
        put("pt-duration", 4)
        put("pt-name", "Arch")
        edit = parts(draft())[0]
        assert edit["duration"] == 1.875 and edit["name"] == "Arch"
        select("tm-snap", "beat")
        t = p.locator('[data-pt="1"] .tm-track')
        bar = t.locator(".tm-bar").bounding_box()
        x, y = bar["x"] + bar["width"] / 2, bar["y"] + bar["height"] / 2
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x + bar["width"] / 4, y, steps=7)
        p.mouse.up()
        expect(el("pt-delay")).to_have_value("5")
        click("cm-undo")
        expect(el("pt-delay")).to_have_value("4")
        click("cm-redo")
        expect(el("pt-delay")).to_have_value("5")
        click("pt-split")
        expect(el("pt-range")).to_have_value("49-96")
        expect(el("pt-no")).to_have_value("5")
        before = draft()
        p.locator('[data-pt-key="pan"]').click()
        expect(el("cm-status")).to_contain_text("belongs to part 3")
        assert draft() == before
        click("pt-release")
        windows = draft()["cues"][3]["transition"]["individual"]
        ids = [f["id"] for f in original["fixtures"]]
        assert "iris" in windows[ids[47]] and "iris" not in windows[ids[48]]
        assert "pan" in windows[ids[48]]
        click("cm-undo")
        click("pt-open")
        expect(el("tm-label")).to_have_text("P5 · Iris")
        expect(el("it-range")).to_have_value("49-96")
        select("tm-display", "beats")
        put("tm-end", "3")
        assert (
            draft()["cues"][3]["transition"]["individual"][ids[48]]["iris"]["end"]
            == 0.75
        )
        click("tm-parts")
        click("pt-delete")
        assert len(parts(draft())) == 4
        click("pt-add")
        expect(el("pt-no")).to_have_value("5")
        put("pt-range", "1-6")
        expect(el("pt-count")).to_have_text("6 fixtures")
        put("pt-duration", 20)
        expect(el("tm-notice")).to_contain_text("interrupts")
        click("pt-score")
        assert len(parts(draft())) == 6
        click("cm-undo")
        expect(el("tm-notice")).to_be_visible()
        print(
            "Drag, undo, split, overlap guard, fine timing, long fade, scoring OK",
            flush=True,
        )
        click("tm-ai")
        if el("tm-ask").inner_text().strip() != "Draft commands":
            p.route("http://127.0.0.1:5193/api/direct", lambda route: route.abort())
        el("tm-brief").fill("Retime part 1 after 1 second over 3 seconds")
        click("tm-ask")
        expect(el("tm-lines")).to_have_value("part 1 time 1s 3s")
        click("tm-run")
        updated = draft()
        assert parts(updated)[0]["delay"] == 1 and parts(updated)[0]["duration"] == 3
        el("tm-brief").fill("Make part 3 slower")
        click("tm-ask")
        expect(el("tm-lines")).to_have_value("part 3 stretch 150")
        click("tm-run")
        edited = draft()
        assert parts(edited)[2]["duration"] == parts(original)[2]["duration"] * 1.5
        click("tm-file")
        assert (
            json.loads(download("tm-export"))["transition"]
            == edited["cues"][3]["transition"]
        )
        sheet = download("tm-csv")
        assert '"Part 1"' in sheet and "Override · Part 3" in sheet
        click("cm-save")
        expect(p.locator("#dialog")).to_be_hidden()
        assert save()["cues"] == edited["cues"]
        go("undo")
        assert save()["cues"] == original["cues"]
        if "--offline" not in sys.argv:
            p.goto(url + "?show=parts&cue=4&rig=strip", timeout=30000)
            click("cm-play")
            select("cm-scope", "fade")
            sample = draft()
            assert (
                len(sample["fixtures"]) == 1
                and sample["fixtures"][0]["ledCount"] == 120
            )
            assert len(parts(sample)) == 3
            assert len({scrub(n) for n in [0.2, 0.5, 0.8]}) == 3
            click("pt-open")
            expect(el("tm-label")).to_have_text("P1 · Color")
            expect(el("tm-start")).to_have_value("20")
            expect(el("tm-end")).to_have_value("78")
            expect(el("it-lane")).to_have_text("Color · 1.13–3.03 s")
            shot("strip")
        assert not errors
        print(
            "Five widths, AI fallback, seconds, proportional retiming, export, apply & undo OK",
            flush=True,
        )
    finally:
        shot("last")
        b.close()
