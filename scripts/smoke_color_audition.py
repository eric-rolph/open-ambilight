"""Run against a fresh Nightfall Showcase page. Set OA_SHOTS to keep screenshots."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(page, url):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(30000)
    page.goto(url, wait_until="domcontentloaded")
    expect(q("#status")).to_contain_text("400 fixtures")

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def shot(name):
        if path := os.environ.get("OA_SHOTS"):
            page.screenshot(path=Path(path) / ("color-" + name + ".png"))

    def run():
        q("#ca-run").click()
        expect(q("#ca-progress")).to_be_hidden(timeout=120000)
        expect(q("#ca-rows button").first).to_be_visible()

    before = export()
    page.keyboard.press("Control+k")
    prefix = "cue 7 arc motion 78\ncue 8 arc lock"
    q("#sa-lines").fill(prefix)
    q("#sa-review").click()
    expect(q("#sa-apply")).to_be_enabled()
    q("#sa-colors").click()
    q("#ca-cue").select_option("7")
    expect(q(".ca-pictures canvas")).to_have_count(1)
    q("[data-camera=wide]").click()
    q("[data-camera=side]").click()
    expect(q("[data-camera=audience]")).to_be_disabled()
    q("[data-camera=side]").click()
    q("#ca-limit").fill("-1")
    expect(q("#ca-run")).to_be_disabled()
    q("#ca-limit").fill("0")
    q("#ca-run").click()
    expect(q("#ca-run")).to_have_text("Stop")
    q("#ca-run").click()
    expect(q("#ca-progress")).to_be_hidden()
    expect(q("#ca-stage")).to_be_disabled()
    for key in ["gold", "citrus", "rose"]:
        q("[data-palette=" + key + "]").click()
    run()
    expect(q("#ca-stage")).to_be_disabled()
    expect(q("#ca-rows")).to_contain_text("luma limit")
    expect(q("#sa-lines")).to_have_value(prefix)
    shot("miss")
    q("#ca-limit").fill("12")
    q("#ca-reset").click()
    expect(q("#ca-rows button")).to_have_count(0)
    run()
    expect(q("#ca-stage")).to_be_enabled()
    expect(q("#ca-times button")).to_have_count(3)
    expect(q("#ca-rows button")).to_have_count(4)
    print(q("#ca-rows").inner_text(), flush=True)
    shot("desktop")
    # Pick another passing candidate and inspect the same replay in detail.
    q("#ca-rows button").filter(has_text="Fits").first.click()
    palette = q("#ca-rows button[aria-pressed=true]").get_attribute("data-result")
    q("#ca-angle").select_option("wide")
    q("#ca-times button").first.click()
    moment = q("#ca-times button").first.inner_text()
    q("#ca-detail").click()
    expect(q("#fr-go")).to_be_enabled()
    expect(q("#fr-camera")).to_have_value("wide")
    expect(q("#fr-time")).to_contain_text(moment)
    expect(q("#fr-color")).to_contain_text("Warmer")
    shot("compare")
    q("#fr-go").click()
    expect(q("#ca-stage")).to_be_enabled()
    for w, h in [(850, 720), (390, 844)]:
        page.set_viewport_size({"width": w, "height": h})
        q("#ca-reason").scroll_into_view_if_needed()
        for selector in [".color-desk", ".ca-body", ".ca-review", "#ca-rows"]:
            assert q(selector).evaluate("e => e.scrollWidth <= e.clientWidth + 1"), (selector, w)
        shot(str(w))
    q("#ca-stage").click()
    expect(q(".color-desk")).to_have_count(0)
    expect(q("#sa-lines")).to_have_value(prefix + "\ncue 7 arc palette " + palette)
    expect(q("#sa-time")).to_have_text(moment)
    page.set_viewport_size({"width": 1490, "height": 920})
    q("#sa-colors").click()
    expect(q("[data-palette="+palette+"]")).to_be_disabled()
    q("#ca-cue").select_option("8")
    expect(q("#ca-run")).to_be_disabled()
    expect(q("#ca-status")).to_contain_text("protected")
    q("#ca-close").click()
    q("#sa-restore").click()
    expect(q("#sa-lines")).to_have_value(prefix)
    q("#sa-cancel").click()
    expect(q("#dialog")).to_be_hidden()
    assert export() == before
    assert not errors, errors
    print("Nightfall limit, stop, two views, alternate palette, replay, mobile, protection, undo, unchanged show passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width": 1490, "height": 920}, reduced_motion="reduce", service_workers="block")
        check(page, sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4173/")
        browser.close()
