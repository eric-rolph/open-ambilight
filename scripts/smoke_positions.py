"""Rehearse lighting positions in a fresh, muted preview without opening output."""

import argparse
import csv
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page, base, output, gpu):
    def sc(key):
        return page.locator(f'#dialog [data-sc="{key}"]')

    def sheet():
        with page.expect_download() as download:
            sc("report").click()
        with download.value.path().open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        data = {int(row["Fixture number"]): row for row in rows}
        assert len(data) == len(rows)
        return data

    def drag(handle, dx, dy):
        expect(handle).to_be_visible()
        box = handle.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()

    def shifted(old, new, field, delta):
        for number, row in old.items():
            if number > 24:
                assert row == new[number], number
                continue
            assert abs(float(new[number][field]) - float(row[field]) - delta) < 0.00001
            for col in (
                "Local X m",
                "Local Y m",
                "Local Z m",
                "Fixture ID",
                "Universe",
                "Channel",
            ):
                assert row[col] == new[number][col], (number, col)

    url = base.rstrip("/") + "/?show=positions"
    page.goto(url, timeout=45000)
    expect(sc("totals")).to_have_text("144 / 400 attached", timeout=15000)
    expect(sc("count")).to_have_text("24 attached")
    expect(sc("title")).to_have_text("Truss 1")
    expect(sc("selection").locator("option")).to_have_count(10)
    expect(sc("fixture")).to_be_disabled()
    original = sheet()
    assert len(original) == 144
    if gpu:
        expect(page.locator("#stage-gpu")).to_be_visible()
    if output:
        page.screenshot(path=output / "positions.png")
    sc("test").click()
    expect(sc("test-result")).to_contain_text("24 / 24")
    mark = sc("lights").locator('g[pointer-events="none"] text').last
    start = mark.text_content()
    drawing = page.locator("#dialog .sc-cut canvas")
    bounds = drawing.bounding_box()
    drawing.click(position={"x": bounds["width"] / 2 - 56, "y": bounds["height"] / 2})
    expect(mark).not_to_have_text(start)
    if output:
        page.wait_for_timeout(300)
        page.screenshot(path=output / "check-focus.png")
    sc("selection").select_option("5")
    expect(sc("test-result")).to_contain_text("8 / 8")
    sc("selection").select_option("0")
    expect(sc("test-result")).to_contain_text("24 / 24")
    sc("test").click()
    assert sheet() == original
    print("Temporary check on the truss and side tower left the plot unchanged")

    sc("snap").select_option("0")
    center = sc("stage").locator("g[data-position=move] circle")
    drag(center, 0, 9)
    moved = sheet()
    dy = float(moved[1]["Height m"]) - float(original[1]["Height m"])
    assert dy < -0.05, dy
    shifted(original, moved, "Height m", dy)
    sc("undo").click()
    assert sheet() == original
    sc("redo").click()
    assert sheet() == moved
    page.keyboard.down("Shift")
    drag(center, 0, -7)
    page.keyboard.up("Shift")
    upstage = sheet()
    dz = float(upstage[1]["Upstage m"]) - float(moved[1]["Upstage m"])
    assert dz > 0.05, dz
    shifted(moved, upstage, "Upstage m", dz)
    assert moved[1]["Height m"] == upstage[1]["Height m"]
    sc("brief").fill("Move it upstage 50 cm")
    sc("brief").press("Enter")
    expect(page.locator("#dialog output")).to_contain_text("Draft")
    directed = sheet()
    shifted(upstage, directed, "Upstage m", 0.5)
    print("3D drag, undo, redo and local direction on 24 heads passed")

    drag(sc("lights").locator('[data-member="5"] circle').first, 10, 0)
    expect(sc("member")).to_have_value("5")
    single = sheet()
    assert float(single[6]["Local X m"]) > float(directed[6]["Local X m"])
    assert [k for k in single if single[k] != directed[k]] == [6]
    sc("offset-0").fill("300")
    sc("offset-0").press("Enter")
    expect(page.locator("#dialog output")).to_contain_text("outside the venue")
    assert sheet() == single
    sc("offset-1").fill("-0.8")
    sc("offset-1").press("Enter")
    offset = sheet()
    assert float(offset[6]["Local Y m"]) == -0.8
    assert [k for k in offset if single[k] != offset[k]] == [6]
    sc("existing").click()
    expect(sc("numbers")).to_have_value("1-24")
    sc("numbers").fill("21-24")
    sc("detach").click()
    expect(sc("count")).to_have_text("20 attached")
    assert set(offset) - set(sheet()) == {21, 22, 23, 24}
    sc("link").click()
    assert sheet() == offset
    sc("numbers").fill("23, 21-22, 24")
    sc("inset").fill("1")
    sc("drop").fill("0.65")
    sc("line").click()
    final = sheet()
    row = [final[n] for n in (23, 21, 22, 24)]
    assert [int(r["Hang order"]) for r in row] == [21, 22, 23, 24]
    xs = [float(r["Local X m"]) for r in row]
    span = float(page.locator('#dialog [data-field="width"]').input_value()) - 2
    for i, x in enumerate(xs):
        assert abs(x - (i / 3 - 0.5) * span) < 0.0001
    assert all(float(r["Local Y m"]) == -0.65 for r in row)
    assert all(final[i] == offset[i] for i in final if not 21 <= i <= 24)
    print("Individual adjustment, detach, link in place and ordered spacing passed")

    sc("apply").click()
    expect(page.locator("#dialog")).to_be_hidden()
    page.reload(timeout=45000)
    expect(sc("totals")).to_have_text("144 / 400 attached", timeout=15000)
    assert sheet() == final
    print("Applied movement persisted across reload with identical position sheet")
    for width, height in [(1152, 720), (768, 800), (390, 844), (320, 640)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(150)
        for selector in [
            "#dialog",
            "#dialog header",
            "#dialog section",
            ".sc-bar",
            ".sc-plot",
            "#dialog form",
        ]:
            assert page.locator(selector).evaluate(
                "el => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight > 0"
            ), (width, selector)
        if output:
            page.screenshot(path=output / f"positions-{width}.png")
    print("Responsive layouts passed")
    page.set_viewport_size({"width": 1440, "height": 880})
    page.goto(url + "&rig=theatre", timeout=45000)
    expect(sc("title")).to_have_text("Front of house", timeout=15000)
    expect(sc("count")).to_have_text("12 attached")
    assert len(sheet()) == 28
    if output:
        page.screenshot(path=output / "theatre-positions.png")
    print("Theatre study passed")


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
            if args.amd
            else None,
        )
        page = browser.new_page(
            service_workers="block", viewport={"width": 1440, "height": 880}
        )
        page.set_default_timeout(9000)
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
