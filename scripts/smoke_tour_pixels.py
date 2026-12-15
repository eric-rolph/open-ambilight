"""Route Nightfall across venues, reload maps and exercise Show/Undo in muted Chrome."""

import csv
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(exist_ok=True, parents=True)

with TemporaryDirectory() as tmp, sync_playwright() as pw:
    app = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = app.new_page(viewport={"width": 1440, "height": 910}, service_workers="block",
                     reduced_motion="reduce", accept_downloads=True)
    p.set_default_timeout(10000)
    errors = []
    p.on("pageerror", lambda ex: errors.append(ex.stack))
    q = p.locator

    def t(key):
        return q("#tr-" + key)

    def act(name):
        q(f'[data-act="{name}"]:visible').first.click()

    def get(button, name):
        with p.expect_download() as download:
            button.click()
        file = download.value
        if out:
            file.save_as(out / name)
        return file.path().read_text(encoding="utf-8-sig")

    def snap(name):
        if out:
            p.wait_for_timeout(450)
            p.screenshot(path=out / (name + ".png"))

    def coverage(n):
        expect(q(".tr-px-summary b")).to_have_text(f"{n} of 96 looks routed")

    def check(name, n, size):
        mapping = get(t("mapfile"), name + "-map.json")
        rows = list(csv.DictReader(io.StringIO(get(t("csv"), name + "-mapping.csv"))))
        assert any(row["To Pixel feed"] == "matrix-center" for row in rows)
        path = Path(tmp) / "roundtrip.json"
        path.write_text(mapping, encoding="utf-8")
        with p.expect_file_chooser() as picker:
            t("import").click()
        picker.value.set_files(path)
        expect(t("destination")).to_have_value("file")
        coverage(n)
        t("export").click()
        expect(t("progress")).to_contain_text("looks checked", timeout=36000)
        expect(t("px-coverage")).to_contain_text(f"{n} of 96 looks routed")
        if size == 1:
            expect(t("head-note")).to_contain_text("31 looks still light")
            assert not q(".tr-checklist").get_by_text("Lost light", exact=True).count()
        t("consent").check()
        result = json.loads(get(t("export"), name + ".show.json"))
        assert len(result["fixtures"]) == size
        if size == 48:
            assert result["name"].endswith("Arena")
        assert any(f.get("pixelFeed") == "matrix-center" for f in result["fixtures"])
        assert len(result["cues"]) == 32 and all(len(c["pixelTracks"]) == 2 for c in result["cues"])
        print(name, t("progress").inner_text(), flush=True)

    p.goto(base + "?show=nightfall&mix=voices", timeout=30000)
    act("project")
    act("tour")
    expect(t("destination")).to_have_value("arena")
    expect(t("camera")).to_have_value("0")
    print("Loaded", q("script[type=module][src]").first.get_attribute("src"), flush=True)
    coverage(64)
    t("cue").select_option("6")
    expect(t("px-now")).to_have_text("Open water")
    t("px-restore").click()
    coverage(96)
    expect(t("px-restore")).to_be_hidden()
    center = q("[data-feed=strip-center]")
    expect(center).to_have_value("matrix-center")
    expect(q('[data-route=strip-center]')).to_contain_text("Chevrons")
    t("undo").click()
    coverage(64)
    t("px-restore").click()
    snap("Nightfall-Arena")
    for w in [1024, 375, 320]:
        p.set_viewport_size({"width": w, "height": 750})
        for sel in ["#dialog", ".tr-tabs", "#tr-settings", ".tr-px"]:
            assert q(sel).evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (w,sel)
        if w == 375:
            t("jump").click()
            expect(t("px-now")).to_be_in_viewport()
            snap("Nightfall-Routes-Phone")
    p.set_viewport_size({"width": 1440, "height": 910})
    check("Nightfall-Arena", 96, 48)
    t("destination").select_option("sandstone")
    coverage(0)
    expect(q(".tr-px")).to_contain_text("No matrix panels or strips")
    t("destination").select_option("strip120")
    coverage(32)
    expect(t("camera")).to_have_value("pixels")
    expect(t("px-restore")).to_be_hidden()
    center.select_option("strip-ambient")
    expect(q('[data-route=strip-center]')).to_contain_text("Ripple")
    center.select_option("layers")
    coverage(0)
    t("undo").click()
    expect(center).to_have_value("strip-ambient")
    center.select_option("auto")
    expect(q('[data-route=strip-center]')).to_contain_text("Chevrons")
    snap("Nightfall-Ribbon")
    check("Nightfall-Ribbon", 32, 1)
    t("apply").click()
    expect(q("#dialog")).to_be_hidden()
    act("assist")
    q("#sa-px summary").click()
    expect(q("#sa-px-hint")).to_contain_text("Routed to Center stage strips")
    expect(q("#sa-px-summary")).to_contain_text("120 LEDs")
    p.keyboard.press("Escape")
    act("undo")
    expect(q("#status")).to_contain_text("400")
    act("redo")
    expect(q("[data-act=outputs]").first).to_contain_text("Preview")
    if not q('[data-act="fixture:0"]:visible').count():
        act("expand:center")
    act("fixture:0")
    feed = q('[data-key="fixture.pixelFeed"]')
    expect(feed).to_have_value("matrix-center")
    feed.select_option("strip-rim")
    expect(feed).to_have_value("strip-rim")
    act("assist")
    if not q("#sa-px").evaluate("e=>e.open"):
        q("#sa-px summary").click()
    expect(q("#sa-px-summary")).to_contain_text("120 LEDs")
    expect(q("#sa-px-hint")).to_contain_text("Routed to Center stage strips")
    p.keyboard.press("Escape")
    act("project")
    with p.expect_download() as download:
        act("save")
    changed = json.loads(download.value.path().read_text(encoding="utf-8-sig"))
    assert changed["fixtures"][0]["pixelFeed"] == "strip-rim"
    p.goto(base + "?show=nightfall&mix=voices&panel=transfer&at=31", timeout=30000)
    expect(t("px-now")).to_have_text("Open water")
    coverage(64)
    t("px-restore").click()
    coverage(96)
    assert not errors, errors
    print("Recovery, reduced rigs, phone, map roundtrip, review, export, editor, Undo and Redo passed.")
    app.close()
