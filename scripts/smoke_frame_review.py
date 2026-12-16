# Validate two saved treatments in the isolated Nightfall Showcase.
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def review(page, url, bundle):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(20000)
    page.goto(url, wait_until="domcontentloaded")
    expect(q("#status")).to_contain_text("400 fixtures")
    looks = [v["name"] for v in json.loads(bundle.read_bytes())["versions"]]
    assert len(looks) >= 2
    if "Afterglow" in looks and "Ice" in looks:
        looks = ["Ice", "Afterglow"]
    if "Glacier" in looks and "Ember" in looks:
        looks = ["Glacier", "Ember"]

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def shot(name):
        if dest := os.environ.get("OA_SHOTS"):
            page.screenshot(path=Path(dest) / ("compare-" + name + ".png"))

    def ready():
        expect(q("#fr-go")).to_be_enabled()
        expect(q("#fr-message")).to_be_hidden()
        assert q(".frame-review").evaluate("e => e.scrollWidth <= e.clientWidth + 1")

    original = export()
    page.keyboard.press("Control+k")
    expect(q("#sa-frames")).to_be_hidden()
    with page.expect_file_chooser() as chooser:
        q("#sa-open").click()
    chooser.value.set_files(bundle)
    expect(q("#sa-transfer-status")).to_contain_text("Imported")
    q("[data-load]").filter(has_text=looks[1]).first.click()
    expect(q("#sa-frames")).to_be_visible()
    shot("assistant")
    lines = q("#sa-lines").input_value()
    q("#sa-frames").click()
    ready()
    expect(q("#fr-source")).to_contain_text("Nightfall analysis · demo wall")
    expect(q("#sa-play")).to_have_attribute("aria-label", "Play preview")
    t = q("#sa-time").text_content()
    q("#fr-base").select_option(label=looks[0])
    q("#fr-scrub").fill("30.505")
    ready()
    expect(q("#fr-time")).to_have_text("00:30.505")
    expect(q("#fr-change")).not_to_have_text("0.0% changed")
    expect(q("#fr-images canvas")).to_have_count(2)
    expect(q("#fr-images")).to_have_attribute("data-time", "00:30.505")
    read = "els => els.map(e => e.toDataURL())"
    hashes = q("#fr-images canvas").evaluate_all(read)
    assert hashes[0] != hashes[1]
    frame = q("#fr-split").bounding_box()
    page.mouse.click(frame["x"] + frame["width"] * .4, frame["y"] + frame["height"] * .5)
    assert 37 <= int(q("#fr-split").input_value()) <= 42
    page.keyboard.press("ArrowRight")
    shot("split")
    q("button[data-mode=pair]").click()
    shot("pair")
    with page.expect_download() as image:
        q("#fr-save").click()
    png = image.value.path().read_bytes()
    assert png[:4] == b"\x89PNG" and int.from_bytes(png[16:20], "big") == 1282
    if dest := os.environ.get("OA_SHOTS"):
        image.value.save_as(Path(dest) / "Nightfall-pair.png")
    q("button[data-mode=diff]").click()
    expect(q("#fr-images canvas")).to_have_count(1)
    shot("diff")
    q("#fr-next").click()
    ready()
    expect(q("#fr-time")).to_have_text("00:30.530")
    q("#fr-back").click()
    q("button[data-mode=split]").click()
    ready()
    expect(q("#fr-images canvas")).to_have_count(2)
    expect(q("#fr-images")).to_have_attribute("data-time", "00:30.505")
    again = q("#fr-images canvas").evaluate_all(read)
    print("Seek equality", [x == y for x,y in zip(again,hashes)], q("#fr-time").text_content(), q("#fr-change").text_content(), len(again))
    shot("again")
    if os.environ.get("OA_SHOTS"):
        import base64
        for i, image in enumerate(hashes + again):
            (Path(os.environ["OA_SHOTS"]) / f"seek-{i}.png").write_bytes(base64.b64decode(image.split(",")[1]))
    assert again == hashes
    q("#fr-back-beat").click()
    ready()
    assert float(q("#fr-scrub").input_value()) < 30.1
    q("#fr-next-beat").click()
    ready()
    expect(q("#fr-time")).to_have_text("00:30.505")
    q("#fr-camera").select_option("rear")
    ready()
    shot("rear")
    q("#fr-wall").select_option("patch")
    ready()
    expect(q("#fr-source")).to_contain_text("matrix program")
    q("#fr-camera").select_option("pixels")
    ready()
    expect(q("#fr-source")).to_contain_text("RGB rows")
    q("#fr-cue").select_option(index=0)
    ready()
    expect(q("#fr-change")).to_have_text("0.0% changed")
    page.keyboard.press("Escape")
    expect(q(".frame-review")).to_have_count(0)
    expect(q("#sa-time")).to_have_text(t)
    expect(q("#sa-lines")).to_have_value(lines)
    page.set_viewport_size({"width": 390, "height": 844})
    shot("phone-editor")
    q("#sa-frames").click()
    q("#fr-base").select_option(label=looks[0])
    q("#fr-scrub").fill("30.505")
    ready()
    shot("phone-pair")
    q("button[data-mode=split]").click()
    shot("phone")
    q("#fr-go").click()
    expect(q(".frame-review")).to_have_count(0)
    expect(q("#sa-time")).to_have_text("00:30.50")
    page.set_viewport_size({"width": 1520, "height": 920})
    expect(q("#sa-lines")).to_have_value(lines)
    q("#sa-cancel").click()
    expect(q("#dialog")).to_be_hidden()
    assert export() == original
    assert not errors, errors
    print("Saved looks, split, pair, difference, PNG, beats, seeks, wall, rear, pixels, mobile, cancel and unchanged original passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width": 1520, "height": 920}, reduced_motion="reduce",
                                service_workers="block")
        review(page, sys.argv[1], Path(sys.argv[2]))
        browser.close()
