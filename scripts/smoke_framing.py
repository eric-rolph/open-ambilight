"""Exercise framing in muted Chrome with a clean Studio session."""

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
    p.set_default_timeout(12000)
    p.on("dialog", lambda d: d.accept())
    p.goto(url + "?show=framing&at=18&edit=1", timeout=30000)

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
            p.screenshot(path=str(base / ("cut-" + k + ".png")))

    def setField(name, v):
        t = p.get_by_label(name, exact=True)
        t.fill(str(v))
        t.press("Tab")

    def preset(name):
        p.locator('.bf-shapes [data-shape="' + name + '"]').click()

    def changedLayer(data):
        return next(
            layer
            for layer in data["cues"][2]["layers"]
            if layer["target"] == "truss" and "iris" in layer
        )

    try:
        expect(p.locator("#bf-name")).to_have_text("Custom")
        expect(p.locator("#bf-save")).to_be_disabled()
        p.wait_for_timeout(550)
        shot("editor")
        for width, height in [(1280, 720), (936, 745), (375, 812), (320, 690)]:
            p.set_viewport_size(dict(width=width, height=height))
            p.wait_for_timeout(75)
            assert p.locator(".bf-head,.bf-deck,.bf-tools").evaluate_all(
                "ns=>ns.every(n=>n.scrollWidth<=n.clientWidth+1)"
            ), width
            expect(p.locator("#bf-inherit")).to_be_visible()
        p.set_viewport_size(dict(width=1540, height=960))
        preset("diamond")
        expect(p.get_by_label("Frame rotation", exact=True)).to_have_value("45")
        p.locator("#bf-compare").click()
        expect(p.locator("#bf-compare")).to_have_attribute("aria-pressed", "true")
        p.locator("#bf-reset").click()
        expect(p.locator("#bf-save")).to_be_disabled()
        p.locator("#bf-inherit").click()
        expect(p.locator("#bf-area")).to_have_text("100.0% open")
        p.keyboard.press("Escape")
        data = save()
        assert len(data["fixtures"]) == 400 and len(data["cues"]) >= 10
        target = changedLayer(data)
        assert target["framing"]["rotation"] == -12
        if base:
            (base / "cut.show.json").write_text(
                json.dumps(data, ensure_ascii=False), encoding="utf8"
            )
        go("framing")
        preset("box")
        p.locator("#bf-play").click()
        p.wait_for_timeout(400)
        p.locator("#bf-play").click()
        expect(p.locator("#bf-compare")).to_have_attribute("aria-pressed", "false")
        handle = p.locator('[data-blade="0"] .bf-knob')
        box = handle.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x, y + 46, steps=9)
        p.mouse.up()
        a = float(p.get_by_label("Top cut", exact=True).input_value())
        assert 27 < a < 32, a
        setField("Left angle", -9)
        setField("Frame rotation", 21)
        setField("Right cut", 100)
        expect(p.locator("#bf-area")).to_have_text("0.0% open")
        expect(p.locator("#bf-note")).to_contain_text("closed")
        setField("Right cut", 22)
        p.locator("#bf-camera").select_option("6")
        p.wait_for_timeout(360)
        shot("custom")
        p.locator("#bf-save").click()
        expect(p.locator("#dialog")).to_be_hidden()
        updated = save()
        shape = changedLayer(updated)["framing"]
        assert (
            abs(shape["cuts"][0] * 100 - a) < 1e-6
            and shape["cuts"][1:] == [0.22, 0.17, 0.17]
            and shape["angles"] == [0, 0, 0, -9]
            and shape["rotation"] == 21
        ), shape
        go("undo")
        assert save()["cues"] == data["cues"]
        go("redo")
        assert save()["cues"] == updated["cues"]
        go("framing")
        p.locator("#bf-inherit").click()
        p.locator("#bf-save").click()
        assert "framing" not in changedLayer(save())
        go("undo")
        p.reload()
        expect(p.get_by_label("Frame rotation", exact=True)).to_have_value("21")
        p.keyboard.press("Escape")
        assert not errors, errors
        print(
            "400 fixtures, four widths, drag, play, original, rotation, cancellation, apply, undo/redo, inheritance and reload verified.",
            flush=True,
        )
    finally:
        shot("last")
    b.close()
