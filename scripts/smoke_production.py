"""Headless Studio FX, set editor and production exchange. No device access."""
from pathlib import Path
import json
import os
import sys
import tempfile
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright

url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    work = Path(folder)
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.set_default_timeout(7000)
    p.goto(url + "?show=effects&at=99", timeout=25000)

    def act(key):
        p.locator(f'[data-act="{key}"]:visible').first.click()

    def fx(key):
        return p.locator("#fx-" + key)

    def sc(key):
        return p.locator(f'[data-sc="{key}"]')

    def package(key):
        return p.locator("#pkg-" + key)

    def save(button, filename):
        path = work / filename
        with p.expect_download() as result:
            button.click()
        result.value.save_as(path)
        return path

    def drag(x, y, dx, dy):
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x + dx, y + dy, steps=6)
        p.mouse.up()

    print(p.locator("script[type=module][src]").first.get_attribute("src"))
    expect(p.locator("#stage-gpu")).to_be_visible()
    act("packages")
    archive = save(package("archive"), "studio.zip")
    with ZipFile(archive) as z:
        assert z.testzip() is None
        assert all(k in z.namelist() for k in [
            "lighting/rig.mvr", "production.json", "effects/previews.otio",
            "power/circuits.csv", "effects/markers.mid", "scenery/set.glb"])
        show = json.loads(z.read("show.json"))
        assert len(show["fixtures"]) == 400
        assert len(show["effects"]) == 16
        assert len(show["set"]) == 4
    if os.getenv("STUDIO_SAMPLE_DIR"):
        target = Path(os.environ["STUDIO_SAMPLE_DIR"]) / "Sky bloom.production.zip"
        target.write_bytes(archive.read_bytes())
    otio = save(package("otio"), "edit.otio")
    package("file").set_input_files(otio)
    expect(package("result")).to_contain_text("16 FX")
    package("mode").select_option("append")
    expect(package("result")).to_contain_text("32 FX")
    package("apply").click()
    expect(p.locator(".fx-track")).to_contain_text("32")
    act("undo")
    expect(p.locator(".fx-track")).to_contain_text("16")
    print("Recovery ZIP, OTIO, validated append and undo OK")
    act("fx")
    fx("score").click()
    expect(p.locator("[data-f=start]")).to_have_value("45")
    fx("place").click()
    box = fx("map").bounding_box()
    drag(box["x"] + box["width"]*.5, box["y"] + box["height"]*.6, 65, 43)
    assert float(p.locator("[data-f=x]").input_value()) > .55
    fx("place").click()
    fx("snap").select_option("free")
    target = p.locator('[data-fx-n="1"]')
    box = target.bounding_box()
    span = p.locator("[data-f=name]")
    span.fill("Edited release")
    drag(box["x"] + box["width"]*.5, box["y"] + 10, 49, 0)
    assert float(p.locator("[data-f=start]").input_value()) > show["effects"][1]["start"] + 4
    box = target.bounding_box()
    drag(box["x"] + box["width"] - 3, box["y"] + 10, 36, 0)
    assert float(p.locator("[data-f=duration]").input_value()) > show["effects"][1]["duration"] + 3
    p.locator('[data-fx-n="5"]').click()
    expect(span).to_have_value("Edited release")
    fx("apply").click()
    act("buildSet")
    sc("add-house").click()
    sc("cad").locator("summary").click()
    for fmt in ("obj", "dxf", "glb"):
        sc("format").select_option(fmt)
        mesh = save(sc("export"), "set." + fmt)
        sc("file").set_input_files(mesh)
        expect(sc("selection").locator("option")).to_have_count(6)
        sc("undo").click()
        expect(sc("selection").locator("option")).to_have_count(5)
        sc("cad").locator("summary").click()
    sc("apply").click()
    print("Row placement, drag, trim, focus handoff and CAD round trips OK")
    act("packages")
    package("file").set_input_files(archive)
    expect(package("result")).to_contain_text("4 objects")
    package("apply").click()
    act("fx")
    for size in [(1280, 800), (768, 600), (390, 844), (320, 660)]:
        p.set_viewport_size({"width": size[0], "height": size[1]})
        p.wait_for_timeout(150)
        assert p.locator("#dialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1")
        expect(fx("apply")).to_be_in_viewport()
    fx("cancel").click()
    assert not errors, errors
    assert p.locator("#stage-gpu").evaluate("c=>c.getContext('webgl2').getError()") == 0
    print("Production recovery and phone, tablet and desktop sizing OK")
    browser.close()
