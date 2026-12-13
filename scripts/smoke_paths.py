"""Browser rehearsal for cue focus paths. Only uses a fresh preview project."""
import argparse
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page, base, output, gpu):
    def f(key):
        return page.locator("#fp-" + key)

    def val(key):
        return float(f(key).input_value())

    def drag(view, index, dx, dy):
        key = f(view).locator(f'[data-fpk="{index}"]')
        box = key.bounding_box()
        x = box["x"] + box["width"] * .5
        y = box["y"] + box["height"] * .5
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=8)
        page.mouse.up()

    def export():
        with page.expect_download() as file:
            f("export").click()
        data = json.loads(file.value.path().read_text())
        assert data["format"] == "open-ambilight/focus-path/1"
        return data["path"], file.value.path()

    url = base.rstrip("/") + "/?show=paths"
    page.goto(url, timeout=45000)
    expect(f("rig")).to_contain_text("12 moving heads", timeout=15000)
    expect(f("changes")).to_contain_text("1 cue")
    expect(f("miss")).to_contain_text("mean offset")
    page.wait_for_timeout(1350)
    if output:
        page.screenshot(path=output / "focus-paths.png")
    f("play").click()
    f("isolate").click()
    expect(f("rig")).to_contain_text("Solo")
    f("isolate").click()
    f("original").click()
    expect(f("miss")).to_contain_text("Original")
    f("draft").click()
    f("pick").select_option("1")
    x, z, h, t = [val(k) for k in ("x", "z", "h", "at")]
    drag("map", 1, 20, 12)
    assert val("x") > x and val("z") < z and val("h") == h
    f("undo").click()
    assert val("x") == x and val("z") == z
    f("redo").click()
    f("front").click()
    drag("map", 1, 8, -15)
    assert val("h") > h
    f("plan").click()
    if gpu:
        expect(f("guides")).to_be_enabled()
        h = val("h")
        drag("overlay", 1, 4, -12)
        assert val("h") > h
        f("guides").click()
        expect(f("overlay")).to_be_hidden()
        f("guides").click()
    drag("strip", 1, 14, 0)
    assert val("at") > t
    f("curve").select_option("linear")
    f("insert").click()
    expect(f("pick").locator("option")).to_have_count(6)
    f("remove").click()
    expect(f("pick").locator("option")).to_have_count(5)
    f("pick").select_option("1")
    z = val("z")
    f("brief").fill("Move key 2 upstage 1 m")
    f("brief").press("Enter")
    expect(f("status")).to_contain_text("Draft")
    assert abs(val("z") - z - 1) < 0.0001
    f("brief").fill("Move key 2 upstage 500 m")
    f("brief").press("Enter")
    expect(f("status")).to_have_class("fp-warn")
    assert abs(val("z") - z - 1) < 0.0001
    f("brief").fill("Over 8 beats")
    f("brief").press("Enter")
    expect(f("details")).to_contain_text("3.75 s path")
    path, file = export()
    f("preset").select_option("center")
    expect(f("pick").locator("option")).to_have_count(2)
    f("file").set_input_files(file)
    expect(f("status")).to_contain_text("Imported")
    assert export()[0] == path
    f("copy").click()
    f("cue").select_option("1")
    f("paste").click()
    expect(f("changes")).to_contain_text("2 cues")
    f("fit").click()
    f("enabled").uncheck()
    expect(f("target")).to_have_text("Inactive")
    f("enabled").check()
    second, _ = export()
    f("cue").select_option("0")
    assert export()[0] == path
    with page.expect_download() as sheet:
        f("sheet").click()
    csv = sheet.value.path().read_text(encoding="utf-8-sig")
    assert "Across m,Height m,Upstage m" in csv and "Verse" in csv
    f("apply").click()
    expect(page.locator("#dialog")).to_be_hidden()
    page.reload()
    expect(f("changes")).to_contain_text("No edits")
    assert export()[0] == path
    f("cue").select_option("1")
    assert export()[0] == second
    f("clear").click()
    f("cancel").click()
    expect(page.locator("#dialog")).to_be_hidden()
    page.locator('[data-act="project"]:visible').first.click()
    page.locator('[data-phase="program"]').click()
    page.locator('#dialog [data-act="paths"]:visible').first.click()
    f("cue").select_option("1")
    assert export()[0] == second
    print("Plan, elevation, stage, timing, undo, prompts, JSON, cues and reload passed")
    for w, h in [(1152, 720), (768, 800), (390, 844), (320, 640)]:
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(150)
        for selector in ["#dialog", ".fp-header", ".fp-transport", ".fp-side", ".fp-chart"]:
            assert page.locator(selector).evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (w, selector)
        if output:
            page.screenshot(path=output / f"focus-{w}.png")
    print("Responsive layouts passed")
    page.set_viewport_size({"width": 1440, "height": 880})
    page.goto(url + "&rig=festival", timeout=45000)
    expect(f("changes")).to_contain_text("1 cue")
    expect(f("rig")).to_contain_text("6 moving heads")
    expect(f("measure")).to_contain_text("48 × 28 m")
    print("Festival", f("rig").inner_text(), f("check").inner_text())
    original, _ = export()
    f("pace-route").click()
    expect(f("deck-peak")).to_contain_text("1.80 m/s")
    short, _ = export()
    assert [k["time"] for k in original["keys"]] == [k["time"] for k in short["keys"]]
    assert short["keys"][0]["x"] > original["keys"][0]["x"]
    f("undo").click()
    assert export()[0] == original
    f("pace").fill("1.6")
    f("pace-time").click()
    expect(f("deck-peak")).to_contain_text("1.60 m/s")
    expect(f("status")).to_contain_text("beyond")
    extended, _ = export()
    assert extended["keys"][-1]["time"] > original["keys"][-1]["time"]
    for a, b in zip(original["keys"], extended["keys"]):
        assert (a["x"], a["depth"], a["y"]) == (b["x"], b["depth"], b["y"])
    f("undo").click()
    f("brief").fill("Walk at 1.8 m/s")
    f("brief").press("Enter")
    expect(f("deck-peak")).to_contain_text("1.80 m/s")
    assert export()[0] == short
    print("Walking pace, location-preserving retime and undo passed")
    if output:
        page.wait_for_timeout(1000)
        page.screenshot(path=output / "festival-path.png")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://localhost:5191/")
    parser.add_argument("--amd", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        flags = ["--mute-audio", "--disable-audio-output"]
        if args.amd:
            flags += ["--enable-gpu", "--disable-software-rasterizer",
                      "--force-low-power-gpu", "--use-angle=vulkan"]
        browser = pw.chromium.launch(
            channel="chrome", headless=True, args=flags,
            env={**os.environ, "VK_LOADER_DRIVERS_SELECT": "*amd-vulkan64.json"}
            if args.amd else None,
        )
        page = browser.new_page(service_workers="block", viewport={"width": 1440, "height": 880})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            exercise(page, args.url, args.output, args.amd)
            assert not errors, errors
        finally:
            if errors:
                print(errors)
            browser.close()


if __name__ == "__main__":
    main()
