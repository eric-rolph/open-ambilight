"""Exercise both Followspot views with a synthetic input. No cameras or hardware."""

import argparse
import base64
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def camera(page, path):
    # The supplied fixture is read into a browser canvas, never uploaded.
    jpeg = base64.b64encode(path.read_bytes()).decode("ascii")
    page.add_init_script(
        """navigator.mediaDevices.getUserMedia = async () => {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,"""
        + jpeg
        + """'
      await image.decode()
      const c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const g = c.getContext('2d')
      g.drawImage(image,0,0)
      window.fake = c.captureStream(15)
      window.draw = setInterval(() => g.drawImage(image,0,0),70)
      return window.fake
    }"""
    )


def test_view(page, base, standalone, photo, output):
    def field(key):
        return page.locator("#fs-" + key)

    def read_take():
        with page.expect_download() as saved:
            field("path-export").click()
        payload = json.loads(saved.value.path().read_text())
        assert set(payload) == {"format", "path"}
        assert payload["format"] == "open-ambilight/focus-path/1"
        path = payload["path"]
        assert set(path) == {"active", "keys"} and path["active"]
        keys = path["keys"]
        assert 2 <= len(keys) <= 128
        assert keys[0]["time"] == 0 and keys[-1]["time"] >= 0.25
        for i, key in enumerate(keys):
            assert set(key) == {"time", "x", "depth", "y", "curve"}
            assert key["curve"] == "smooth"
            assert all(0 <= key[axis] <= 1 for axis in ("x", "y", "depth"))
            if i:
                assert key["time"] > keys[i - 1]["time"]
        return keys

    page.goto(
        base + ("follow.html" if standalone else "?show=followspot"), timeout=45000
    )
    expect(page.locator("[data-person]")).to_have_count(3)
    expect(field("arm")).to_be_disabled()
    expect(field("record")).to_be_disabled()
    field("prompt").fill("Group 1 and 3")
    field("prompt").press("Enter")
    expect(field("group")).to_have_attribute("aria-pressed", "true")
    expect(field("count")).to_contain_text("2 picked")
    field("prompt").fill("Beam 3.2 m")
    field("prompt").press("Enter")
    expect(field("diameter")).to_have_value("3.2")
    with page.expect_download() as file:
        field("save").click()
    data = json.loads(file.value.path().read_text())
    assert data["setup"]["mode"] == "group" and "live" not in data
    field("single").click()
    field("setup").set_input_files(file.value.path())
    expect(field("group")).to_have_attribute("aria-pressed", "true")
    field("split").click()
    field("all").click()
    field("hand").click()
    field("canvas").click()
    expect(field("hand")).to_have_attribute("aria-pressed", "true")
    field("record").click()
    expect(field("record-timer")).to_be_visible()
    field("record-cancel").click()
    expect(field("path-export")).to_be_hidden()
    field("mute").click()
    expect(field("result")).to_contain_text("0 /")
    field("mute").click()
    field("hand").click()
    expect(field("result")).to_contain_text("6 / 6")
    for w, h in [(320, 700), (390, 844), (1360, 880)]:
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(200)
        for selector in ["#dialog", ".fs-bar", ".fs-side"]:
            assert page.locator(selector).evaluate(
                "e=>e.scrollWidth<=e.clientWidth+1"
            ), selector
        if output:
            name = "standalone" if standalone else "studio"
            page.screenshot(path=output / f"{name}-{w}.png")
    if not standalone:
        field("stage").click()
        expect(page.locator("#stage-gpu")).to_be_visible()
        page.wait_for_timeout(440)
        if output:
            page.screenshot(path=output / "follow-3d.png")
    field("group").click()
    field("record").click()
    expect(field("assign")).to_be_disabled()
    expect(field("hand")).to_be_disabled()
    expect(field("arm")).to_be_disabled()
    field("prompt").fill("Follow 2")
    field("prompt").press("Enter")
    expect(field("status")).to_contain_text("Stop recording")
    page.wait_for_timeout(1100)
    field("record-timer").click()
    keys = read_take()
    assert any(k["x"] != keys[0]["x"] for k in keys[1:])
    if not standalone:
        field("path-edit").click()
        expect(page.locator("#fp-layer option:checked")).to_contain_text(
            "Followspot path"
        )
        expect(page.locator("#fp-rig")).to_contain_text("6 moving heads")
        page.locator("#fp-apply").click()
        expect(page.locator("#dialog")).to_be_hidden()
        page.locator('[data-act="project"]:visible').first.click()
        page.locator('[data-phase="all"]').click()
        page.locator('[data-act="followSpot"]').click()
        expect(field("air")).to_have_text("Preview")
        field("close").click()
    else:
        field("path-discard").click()
        expect(field("path-export")).to_be_hidden()
    if standalone and photo:
        field("single").click()
        field("camera").click()
        page.wait_for_function("document.querySelector('#fs-video').readyState>=2")
        expect(field("status")).to_contain_text("Click the floor corners")
        expect(page.locator("[data-person]")).to_have_count(0)
        field("canvas").scroll_into_view_if_needed()
        rect = field("canvas").bounding_box()
        aspect = field("video").evaluate("v=>v.videoWidth/v.videoHeight")
        w = min(rect["width"], rect["height"] * aspect)
        h = w / aspect
        for x, y in [(0.02, 0.02), (0.98, 0.02), (0.98, 0.98), (0.02, 0.98)]:
            page.mouse.click(
                rect["x"] + rect["width"] / 2 + (x - 0.5) * w,
                rect["y"] + rect["height"] / 2 + (y - 0.5) * h,
            )
        expect(field("status")).to_contain_text("Floor mapped")
        expect(field("source")).to_contain_text("local pose tracking", timeout=45000)
        expect(page.locator("[data-person]").first).to_be_visible(timeout=10000)
        page.locator("[data-person]").first.click()
        expect(field("result")).to_contain_text("6 / 6")
        print("Synthetic feed", field("metrics").inner_text())
        field("record").click()
        page.wait_for_timeout(900)
        page.evaluate("clearInterval(window.draw)")
        expect(field("result")).to_contain_text("0 /")
        expect(field("path-note")).to_contain_text("Target lost.")
        read_take()
        field("stop").click()
        assert page.evaluate('window.fake.getTracks().every(t=>t.readyState==="ended")')
        print(
            "Calibrated local inference, frame loss, fade and camera shutdown passed."
        )
    print("Followspot", "standalone" if standalone else "Studio", "passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://localhost:5191/")
    parser.add_argument(
        "--pose",
        type=Path,
        help="Optional local full-body test JPEG to exercise camera inference.",
    )
    parser.add_argument("--output", type=Path)
    parser.add_argument("--amd", action="store_true")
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
        page = browser.new_page(service_workers="block")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        if args.pose:
            camera(page, args.pose)
        for standalone in (False, True):
            test_view(
                page, args.url.rstrip("/") + "/", standalone, args.pose, args.output
            )
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    main()
