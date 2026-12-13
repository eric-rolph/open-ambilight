"""Exercise moves in black in muted Chrome, including a failed model request on loopback."""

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
    p.goto(url + "?show=marks&cue=4", timeout=30000)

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
            p.screenshot(path=str(base / ("mark-" + k + ".png")))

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

    def scrub(n):
        el("cm-scrub").evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}",
            n,
        )
        p.wait_for_timeout(190)
        return el("mk-angles").inner_text()

    def marks(show):
        return show["cues"][3].get("marks", {})

    def responsive():
        for w, h in [(1280, 720), (920, 760), (735, 890), (375, 812), (320, 690)]:
            p.set_viewport_size({"width": w, "height": h})
            p.wait_for_timeout(120)
            for node in [
                ".mk-top",
                ".mk-dock",
                ".cm-side",
                ".cm-tabs",
                ".cm-scroll",
                "#mk-rows",
            ]:
                overflow = p.locator(node).evaluate("(n)=>n.scrollWidth-n.clientWidth")
                assert overflow <= 1, (w, node, overflow)
            assert p.locator(".cm-tabs").evaluate(
                "e=>new Set([...e.children].map(n=>n.offsetTop)).size===1"
            )
            if w == 375:
                shot("mobile")
            if w <= 375:
                assert el("mk-watch").is_visible()
        p.set_viewport_size({"width": 1540, "height": 960})
        p.wait_for_timeout(150)

    try:
        if "--offline" in sys.argv:
            p.wait_for_function(
                "Boolean(navigator.serviceWorker.controller)", timeout=30000
            )
            p.context.set_offline(True)
            p.reload(timeout=20000)
        click("cm-play")
        original = draft()
        assert len(original["fixtures"]) == 400 and len(marks(original)) == 96
        one, other = [original["fixtures"][n]["id"] for n in [0, 32]]
        expect(el("mk-range")).to_have_value("1-32")
        assert p.locator(".mk-row").count() == 3
        open_pose = scrub(0.02)
        expect(el("mk-light")).to_contain_text("Lit")
        motion = scrub(0.2)
        expect(el("mk-phase")).to_have_text("Moving")
        expect(el("mk-light")).to_contain_text("Dark")
        shot("travel")
        landed = scrub(0.4)
        expect(el("mk-phase")).to_have_text("Ready")
        assert len({open_pose, motion, landed}) == 3
        click("mk-bypass")
        expect(el("mk-angles")).not_to_have_text(landed)
        click("cm-after")
        assert scrub(0.95) == landed
        expect(el("mk-light")).to_contain_text("Lit")
        shot("festival")
        responsive()

        # A bank edit only changes the selected IDs. The scheduled call stays relative to its source cue.
        p.locator('[data-bank="1"]').click()
        expect(el("mk-from")).to_have_value("2")
        put("mk-duration", 42)
        expect(el("mk-fit")).to_contain_text("0 of 32")
        click("mk-set")
        assert marks(draft())[other]["duration"] == 42
        expect(el("mk-phase")).to_have_text("Skipped")
        click("cm-undo")
        click("cm-redo")
        click("cm-undo")
        assert marks(draft()) == marks(original)
        click("mk-copy")
        p.locator('[data-bank="0"]').click()
        click("mk-paste")
        assert marks(draft())[one] == marks(original)[other]
        click("cm-undo")
        bar = p.locator('[data-move="0"]').bounding_box()
        x, y = bar["x"] + 12, bar["y"] + 6
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x + 53, y, steps=6)
        p.mouse.up()
        assert marks(draft())[one]["delay"] > marks(original)[one]["delay"]
        click("cm-undo")
        click("mk-clear")
        assert len(marks(draft())) == 64
        click("mk-auto")
        click("mk-score-cue")
        manual = marks(original)
        auto = marks(draft())
        assert (
            len(auto) == 96
            and auto[one] != manual[one]
            and auto[other] == manual[other]
        )
        click("cm-undo")
        click("cm-undo")
        assert marks(draft()) == manual
        click("mk-direct")
        if url.startswith("http://127.0.0.1:5191"):
            p.route("http://127.0.0.1:5193/api/direct", lambda route: route.abort())
        click("mk-example")
        click("mk-write")
        expect(el("mk-command")).to_have_value("1-32 early 0.2 2 0.25 pan,tilt")
        click("mk-run")
        click("mk-slower")
        click("mk-write")
        expect(el("mk-command")).to_have_value("1-32 stretch 125")
        click("mk-run")
        revised = draft()
        assert marks(revised)[one]["duration"] == 2.5 and marks(revised)[one][
            "lanes"
        ] == ["pan", "tilt"]
        assert marks(revised)[other] == manual[other]
        put("mk-brief", "Start the mark earlier")
        click("mk-write")
        expect(el("mk-command")).to_have_value("1-32 earlier")
        click("mk-run")
        revised = draft()
        assert marks(revised)[one]["delay"] == 0
        assert marks(revised)[one]["duration"] == 2.5
        put("mk-command", "1-96 clear")
        click("mk-run")
        expect(el("mk-feedback")).to_contain_text("same fixture numbers")
        assert marks(draft()) == marks(revised)
        click("cm-save")
        expect(p.locator("#dialog")).to_be_hidden()
        assert save()["cues"] == revised["cues"]
        go("undo")
        assert save()["cues"] == original["cues"]
        if "--offline" not in sys.argv:
            p.goto(url + "?show=marks&cue=4&rig=theatre", timeout=30000)
            click("cm-play")
            small = draft()
            assert len(small["fixtures"]) == 88 and len(marks(small)) == 16
            assert scrub(0.2) != scrub(0.95)
            shot("theatre")
            select("mk-current", "0")
            expect(el("mk-fit")).to_contain_text("No preceding cue")
            select("mk-current", "3")
            select("mk-group", "all")
            click("mk-auto")
            click("mk-score-show")
            extra = draft()
            assert marks(extra) == marks(small)
            assert any(q.get("marks") for i, q in enumerate(extra["cues"]) if i != 3)
        assert not errors
        print(
            "Dark travel, three banks, five widths, drag, copy, AI fallback, Apply and Undo passed.",
            flush=True,
        )
    finally:
        shot("last")
        b.close()
