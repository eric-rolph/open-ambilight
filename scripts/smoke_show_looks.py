"""Check Choreography looks in isolated muted Chrome, on a strip and touring patch."""

import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def test_desk(browser, site, strip, out):
    desk = "strip" if strip else "stage"
    page = browser.new_page(
        viewport={"width": 1440, "height": 900}, service_workers="block"
    )
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def isolate(route):
        req = route.request
        if req.method == "GET" and req.url.startswith((site, "blob:", "data:")):
            route.continue_()
        else:
            errors.append(f"Unexpected {req.method} {req.url}")
            route.abort()

    page.context.route("**/*", isolate)
    page.route("https://static.cloudflareinsights.com/beacon.min.js", lambda route: route.abort())

    def el(key):
        return page.locator("#cm-" + key)

    def read(button):
        with page.expect_download() as dl:
            button.click()
        return json.loads(dl.value.path().read_text(encoding="utf-8-sig"))

    def draft():
        return read(el("download"))

    page.goto(
        site + "?show=motion&cue=9" + ("&rig=strip" if strip else ""), timeout=45000
    )
    el("looks").click()
    el("scrub").fill("0.125")
    source = draft()
    assert len(source["fixtures"]) == (1 if strip else 400)
    el("look-style").select_option("snow" if strip else "canyon")
    el("look-song").click()
    expect(el("group")).to_have_value("song")
    expect(el("bank")).to_have_value("lead")
    expect(el("save")).to_be_disabled()
    el("look-use").click()
    expect(el("save")).to_be_enabled()
    scored = draft()
    assert source["fixtures"] == scored["fixtures"]
    changed = 0
    for a, b in zip(source["cues"], scored["cues"], strict=True):
        assert {**a, "layers": b["layers"]} == b
        if a != b:
            changed += 1
            assert (
                sum(l != r for l, r in zip(a["layers"], b["layers"], strict=True)) == 1
            )
    assert changed > 1
    el("undo").click()
    assert draft() == source
    el("redo").click()
    assert draft() == scored
    el("group").select_option("current")
    el("look-pattern").select_option("sparkle")
    el("look-local").check()
    el("look-color0").fill("#5544ff")
    expect(el("look-palette")).to_have_value("custom")
    el("look-use").click()
    el("scrub").fill("0.2")
    result = draft()
    target = result["cues"][8]["layers"][int(el("layers").input_value())]
    assert target["effect"] == "spark" and target["colors"][0] == "#5544ff"
    assert "color" not in target.get("links", {})
    assert result.get("library") == source.get("library")
    el("looks").click()
    for w, h in ((1440, 900), (940, 740), (390, 844)):
        page.set_viewport_size({"width": w, "height": h})
        page.evaluate(
            "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))"
        )
        for selector in (
            "html",
            ".cm-side",
            ".cm-scroll",
            ".cm-tabs",
            "#cm-looks-panel",
        ):
            overflow = page.locator(selector).evaluate("n=>n.scrollWidth-n.clientWidth")
            assert overflow <= 1, (selector, w, overflow)
        if out:
            page.screenshot(path=out / f"looks-{desk}-{w}.png")
    page.set_viewport_size({"width": 1440, "height": 900})
    el("key").click()
    el("level").fill("53")
    el("level").blur()
    edited = draft()
    layer = edited["cues"][8]["layers"][int(el("layers").input_value())]
    assert layer["choreography"]["keys"][0]["level"] == 0.53
    assert layer["program"]["fields"]["choreography"] == "operator"
    el("save").click()
    page.locator('[data-act="project"]:visible').first.click()
    assert read(page.locator('[data-act="save"]:visible').first) == edited
    assert not errors, errors
    print(f"{desk} · {changed} cue leads scored, keys edited, project matched draft.")
    page.close()


if __name__ == "__main__":
    site = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/").rstrip(
        "/"
    ) + "/"
    folder = os.getenv("STUDIO_SAMPLE_DIR")
    out = Path(folder) if folder else None
    if out:
        out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome", args=["--mute-audio", "--disable-audio-output"]
        )
        for strip in (True, False):
            test_desk(browser, site, strip, out)
        browser.close()
